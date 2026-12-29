import { randomUUID } from 'node:crypto';
import {
  buildBundle,
  checkPlugin,
  type Connection,
  type Evidence,
  type Job,
  JobStep,
  NetworkTest,
  openPluginFiles,
  Plugin,
  type PluginBundle,
  type PluginInput,
  type SignIn,
  slugify,
} from '@studio/core';
import { z } from 'zod';
import type { User } from './auth.ts';
import type { Cloud } from './cloud.ts';
import { apimScope, type Config } from './config.ts';
import type { Connections } from './connections.ts';
import { conflict, notFound, Problem } from './problem.ts';
import type { Store, Stored } from './store.ts';
import { person, type Workbench } from './workbench.ts';

type Item = Stored<'plugin'>;

/** What the WIQD runner needs for one piece of work. It never contains a secret. */
export interface Assignment {
  job: Job;
  bundle?: PluginBundle;
  connector?: {
    displayName: string;
    description: string;
    serverUrl: string;
    signIn: SignIn;
    copilotClientId: string;
    tenantId: string;
  };
  /** Where Microsoft's network test should start, and the system it should reach. */
  network?: { environmentId: string; region: string; host: string };
  titleId?: string;
}

export const FinishInput = z.object({
  ok: z.boolean(),
  error: z.string().max(4000).default(''),
  steps: z.array(JobStep).max(30).default([]),
  result: z
    .object({
      titleId: z.string().max(200).optional(),
      appId: z.string().max(200).optional(),
      shareLink: z.string().max(2000).optional(),
      connectorId: z.string().max(200).optional(),
      /** When the sign-in of a connection that Microsoft runs ends. Empty when it doesn't. */
      until: z.union([z.iso.datetime(), z.literal('')]).optional(),
      networkTest: NetworkTest.optional(),
      detail: z.string().max(2000).optional(),
      sharedWith: z.number().int().optional(),
      references: z
        .array(
          z.object({
            connectionId: z.uuid(),
            id: z.string().max(200),
            hash: z.string().max(64),
            until: z.union([z.literal(''), z.iso.datetime()]).default(''),
          }),
        )
        .max(10)
        .optional(),
      package: z
        .object({ sha256: z.string().max(64), bytes: z.number().int(), base64: z.string().max(1_900_000).optional() })
        .optional(),
      catalog: z
        .array(
          z.object({
            id: z.string().max(300),
            title: z.string().max(300),
            description: z.string().max(1000),
            publisher: z.string().max(200),
            type: z.string().max(100),
            status: z.string().max(100),
          }),
        )
        .max(3000)
        .optional(),
    })
    .prefault({}),
});
export type FinishInput = z.infer<typeof FinishInput>;

const STALE = 15 * 60_000;

export class Plugins {
  private readonly store: Store;
  private readonly cloud: Cloud;
  private readonly bench: Workbench;
  private readonly connections: Connections;
  private readonly config: Config;

  constructor(store: Store, cloud: Cloud, bench: Workbench, connections: Connections, config: Config) {
    this.store = store;
    this.cloud = cloud;
    this.bench = bench;
    this.connections = connections;
    this.config = config;
  }

  async get(id: string): Promise<Item> {
    const item = await this.store.get('plugin', id);
    if (!item) throw notFound('This plugin');
    return item;
  }

  async members(plugin: Pick<Plugin, 'connections'>): Promise<Connection[]> {
    const found = await Promise.all(plugin.connections.map((id) => this.store.get('connection', id)));
    return found.filter((c) => c !== null);
  }

  private async save(user: User, item: Item, action: string, detail = ''): Promise<Item> {
    const saved = await this.store.put('plugin', {
      ...item,
      updatedBy: person(user),
      updatedAt: new Date().toISOString(),
    });
    await this.bench.record(user, action, item.name, item.id, detail);
    return saved;
  }

  async create(user: User, input: PluginInput): Promise<Item> {
    const taken = new Set((await this.store.list('plugin')).map((p) => p.slug));
    const base = slugify(input.name, 30);
    let slug = base;
    for (let n = 2; taken.has(slug); n++) slug = `${base.slice(0, 26)}-${n}`;
    const at = new Date().toISOString();
    const item = Plugin.parse({
      ...input,
      id: randomUUID(),
      slug,
      state: 'draft',
      createdBy: person(user),
      createdAt: at,
      updatedBy: person(user),
      updatedAt: at,
    });
    return this.save(user, item, 'Created plugin');
  }

  async update(user: User, id: string, input: PluginInput, etag: string): Promise<Item> {
    const current = await this.get(id);
    return this.save(user, { ...current, ...input, ...(etag ? { etag } : {}) }, 'Edited plugin');
  }

  async remove(user: User, id: string): Promise<void> {
    const item = await this.get(id);
    if (item.state === 'deployed') throw conflict('Withdraw this plugin before you delete it.');
    await this.store.remove('package', id);
    await this.store.remove('plugin', id);
    await this.bench.record(user, 'Deleted plugin', item.name, id);
  }

  async request(user: User, id: string, kind: 'plugin.package' | 'plugin.deploy' | 'plugin.withdraw') {
    const item = await this.get(id);
    if (kind === 'plugin.withdraw') {
      if (!item.titleId) throw conflict("This plugin isn't deployed.");
    } else {
      const members = await this.members(item);
      const stops = checkPlugin(item, members).filter((c) => c.level === 'stop');
      if (stops.length) throw new Problem(400, 'not_ready', stops.map((s) => s.title).join('. '), { checks: stops });
      // A group that WIQD can't share with is refused now, not after the plugin is built.
      if (kind === 'plugin.deploy') await this.sharedWith(user, item);
    }
    const job = await this.bench.queue(user, kind, id, item.name);
    const action = {
      'plugin.package': 'Asked WIQD to package',
      'plugin.deploy': 'Asked WIQD to deploy',
      'plugin.withdraw': 'Asked WIQD to withdraw',
    };
    await this.bench.record(user, action[kind], item.name, id);
    return job;
  }

  async portable(id: string): Promise<Record<string, string>> {
    const item = await this.get(id);
    return openPluginFiles(item, await this.members(item));
  }

  /** Hands the oldest waiting job to a runner. Work a runner abandoned is offered again. */
  async claim(user: User, runner: string): Promise<Assignment | null> {
    const jobs = (await this.store.list('job')).sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));
    const abandoned = (j: Job) =>
      j.state === 'running' && Date.now() - Date.parse(j.startedAt ?? j.requestedAt) > STALE;
    for (const job of jobs.filter((j) => j.state === 'queued' || abandoned(j))) {
      let claimed: Stored<'job'>;
      try {
        claimed = await this.store.put('job', {
          ...job,
          state: 'running',
          runner,
          startedAt: new Date().toISOString(),
          steps: [],
        });
      } catch {
        continue;
      }
      try {
        return await this.assignment(user, claimed);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await this.store.put('job', {
          ...claimed,
          state: 'failed',
          error: message,
          finishedAt: new Date().toISOString(),
        });
      }
    }
    return null;
  }

  private async assignment(user: User, job: Stored<'job'>): Promise<Assignment> {
    if (job.kind === 'catalog.sync') return { job };
    if (job.kind === 'connector.create' || job.kind === 'network.test') {
      const c = await this.connections.get(job.subjectId);
      const { coworkEnvironmentId: environmentId, coworkRegion: region } = this.config;
      if (c.path === 'extended' && !environmentId) {
        throw conflict("Your network doesn't reach into Cowork's environment yet. Run setup to add that.");
      }
      const network =
        c.path === 'extended' ? { environmentId, region, host: new URL(c.system.url).hostname } : undefined;
      if (job.kind === 'network.test') return { job, ...(network ? { network } : {}) };
      return {
        job,
        ...(network ? { network } : {}),
        connector: {
          displayName: c.displayName,
          description: c.description,
          serverUrl: c.system.url,
          signIn: c.signIn,
          copilotClientId: this.config.copilotClientId,
          tenantId: this.config.tenantId,
        },
      };
    }
    const plugin = await this.get(job.subjectId);
    if (job.kind === 'plugin.withdraw') return { job, titleId: plugin.titleId };
    const settings = {
      tenantId: this.config.tenantId,
      copilotClientId: this.config.copilotClientId,
      apimScope: apimScope(this.config),
    };
    // Packaging shares nothing, so it doesn't matter who is in the groups.
    const emails = job.kind === 'plugin.deploy' ? await this.sharedWith(user, plugin) : [];
    return { job, bundle: buildBundle(plugin, await this.members(plugin), settings, emails) };
  }

  private async sharedWith(user: User, { audience, createdBy }: Plugin): Promise<string[]> {
    if (audience.kind === 'me') return [createdBy.upn];
    if (audience.kind === 'everyone') return [];
    return this.cloud.memberEmails(
      user,
      audience.groups.map((g) => g.id),
    );
  }

  async progress(id: string, runner: string, steps: JobStep[]): Promise<void> {
    const job = await this.running(id, runner);
    await this.store.put('job', { ...job, steps });
  }

  private async running(id: string, runner: string): Promise<Stored<'job'>> {
    const job = await this.store.get('job', id);
    if (!job) throw notFound('This job');
    if (job.state !== 'running' || job.runner !== runner) throw conflict('Another runner has this job.');
    return job;
  }

  async finish(user: User, id: string, runner: string, input: FinishInput): Promise<void> {
    const job = await this.running(id, runner);
    const at = new Date().toISOString();
    const { result } = input;
    await this.store.put('job', {
      ...job,
      state: input.ok ? 'succeeded' : 'failed',
      error: input.error,
      steps: input.steps.length ? input.steps : job.steps,
      finishedAt: at,
    });

    if (job.kind === 'catalog.sync') {
      await this.store.put('catalog', {
        id: 'current',
        at,
        source: 'WIQD',
        error: input.error,
        entries: result.catalog ?? [],
      });
      return;
    }
    if (job.kind === 'connector.create' || job.kind === 'network.test') {
      if (result.networkTest) await this.connections.networkTested(user, job.subjectId, result.networkTest);
      if (job.kind === 'connector.create' && input.ok && result.connectorId) {
        const { connectorId, detail = '', until = '' } = result;
        await this.connections.managedReady(user, job.subjectId, { id: connectorId, until }, detail);
      }
      return;
    }

    for (const { connectionId, ...reference } of result.references ?? []) {
      const c = await this.store.get('connection', connectionId);
      if (c) await this.store.put('connection', { ...c, reference });
    }
    const plugin = await this.store.get('plugin', job.subjectId);
    if (!plugin) return;
    const note = (kind: string, title: string, detail = ''): Evidence[] =>
      [
        { at, by: user.name, kind, result: input.ok ? ('pass' as const) : ('fail' as const), title, detail },
        ...plugin.evidence,
      ].slice(0, 60);
    const next: Item = { ...plugin };
    if (result.titleId) next.titleId = result.titleId;
    if (result.appId) next.appId = result.appId;
    if (result.shareLink) next.shareLink = result.shareLink;
    if (result.package) {
      next.package = { sha256: result.package.sha256, bytes: result.package.bytes, at };
      if (result.package.base64) await this.store.put('package', { id: plugin.id, base64: result.package.base64 });
    }
    if (job.kind === 'plugin.package') {
      next.evidence = note(
        'package',
        input.ok ? 'WIQD checked and packaged it' : 'WIQD could not package it',
        input.error || (result.detail ?? ''),
      );
      if (input.ok && next.state === 'draft') next.state = 'packaged';
    } else if (job.kind === 'plugin.deploy') {
      next.evidence = note(
        'deploy',
        input.ok ? `WIQD deployed version ${plugin.version}` : 'WIQD could not deploy it',
        input.error || (result.detail ?? ''),
      );
      if (input.ok) {
        next.state = 'deployed';
        next.deployedVersion = plugin.version;
      }
    } else if (job.kind === 'plugin.withdraw' && input.ok) {
      next.evidence = note('withdraw', 'WIQD withdrew it');
      Object.assign(next, { state: 'withdrawn', titleId: '', appId: '', shareLink: '', deployedVersion: '' });
    }
    const action = job.kind === 'plugin.package' ? 'Packaged' : job.kind === 'plugin.deploy' ? 'Deployed' : 'Withdrew';
    await this.save(user, next, input.ok ? `${action} plugin` : `${action} plugin: failed`, input.error);
  }
}
