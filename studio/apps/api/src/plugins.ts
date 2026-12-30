import { randomUUID } from 'node:crypto';
import {
  buildBundle,
  callable,
  checkPlugin,
  type Connection,
  discoverOpenApi,
  type Evidence,
  exampleAt,
  exampleOf,
  isBuilt,
  isRegistered,
  type Job,
  nameInAgent365,
  type NetworkTest,
  openPluginFiles,
  pieceOf,
  Plugin,
  type PluginBundle,
  type PluginInput,
  READY_SERVERS_APP,
  shorten,
  slugify,
  swaggerOf,
  systemScope,
  USE_PERMISSION,
} from '@studio/core';
import type { User } from './auth.ts';
import type { Cloud } from './cloud.ts';
import { apimScope, type Config } from './config.ts';
import type { Connections } from './connections.ts';
import { conflict, notFound, Problem } from './problem.ts';
import type { Store, Stored } from './store.ts';
import type { Closing, ServerTarget } from './work/agent365.ts';
import type { ManagedConnector } from './work/managed.ts';
import type { NetworkTarget } from './work/network-test.ts';
import type { Outcome } from './work/plugin.ts';
import type { Signing } from './work/signing.ts';
import { person, type Workbench } from './workbench.ts';

type Item = Stored<'plugin'>;

/** Everything that a piece of work is about. */
export interface Assignment {
  job: Job;
  bundle?: PluginBundle;
  connector?: ManagedConnector;
  /** What has to go at Microsoft: a system that the Studio registered, or a connection that WIQD made somewhere. */
  close?: Closing;
  /** A server in Agent 365 that somebody has to build, or to let the Studio use. */
  server?: ServerTarget;
  /** Where Microsoft's network test should start, and the system it should reach. */
  network?: NetworkTarget;
  titleId?: string;
}

/** What came out of it. */
export type Result = Outcome & { networkTest?: NetworkTest };

export class Plugins {
  private readonly store: Store;
  private readonly cloud: Cloud;
  private readonly bench: Workbench;
  private readonly connections: Connections;
  private readonly config: Config;
  private readonly signing: Signing;

  constructor(
    store: Store,
    cloud: Cloud,
    bench: Workbench,
    connections: Connections,
    config: Config,
    signing: Signing,
  ) {
    this.store = store;
    this.cloud = cloud;
    this.bench = bench;
    this.connections = connections;
    this.config = config;
    this.signing = signing;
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
    await this.signing.assertReady(kind !== 'plugin.package');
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

  /** Looks up everything that a piece of work needs. */
  async assignment(user: User, job: Stored<'job'>): Promise<Assignment> {
    if (job.kind === 'studio.clear') return { job };
    if (job.kind === 'server.open') return { job, server: await this.serverOf(job.subjectId, user.origin) };
    if (job.kind === 'server.close') {
      const name = job.subjectId;
      return { job, close: { name, environmentId: name.startsWith('ext_') ? '' : this.config.coworkEnvironmentId } };
    }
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
          ...(c.system.kind === 'openapi' ? { apiDefinition: await this.definitionOf(c) } : {}),
          signIn: { ...c.signIn, headerName: c.signIn.keys[0]?.name ?? '' },
          copilotClientId: this.config.copilotClientId,
          environmentId: this.config.coworkEnvironmentId,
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

  /** What a REST API may do for this connection, in the form that Power Platform wants. */
  private async definitionOf(c: Connection): Promise<object> {
    const spec = await this.store.get('spec', c.id);
    if (!spec) throw conflict('The API description is missing. Upload it again.');
    const names = callable(c.tools).map((t) => t.name);
    return swaggerOf(spec.content, names, c.system.url, c.signIn.kind === 'api-key' ? c.signIn.keys[0]?.name : '');
  }

  private async serverOf(id: string, origin: string): Promise<NonNullable<Assignment['server']>> {
    const c = await this.connections.get(id);
    const built = isBuilt(c);
    const pieces = await Promise.all(
      c.system.builtFrom.map(async (piece) => {
        if (piece.kind !== 'api') return piece;
        const url = piece.ref.startsWith('/') ? `${origin}${piece.ref}` : piece.ref;
        const source = await this.cloud.document(url);
        const chosen = callable(c.tools).flatMap((t) => {
          const from = pieceOf(c.system, t);
          return from?.piece.id === piece.id ? [from.action] : [];
        });
        const { baseUrl, signIn } = discoverOpenApi(source, url);
        const keyHeader = signIn.kind === 'api-key' ? (signIn.keys[0]?.name ?? '') : '';
        return { ...piece, definition: swaggerOf(source, chosen, baseUrl, keyHeader), keyHeader };
      }),
    );
    const { copilotClientId, clientId, agentEnvironmentId, demoScope, extensionPolicyId } = this.config;
    const example = exampleOf(exampleAt(c.system.url));
    const own = isRegistered(c) ? c.system.builtFrom[0] : undefined;
    if (own && !c.demo) throw conflict('This Studio only registers its own demo systems.');
    return {
      connectionId: c.id,
      displayName: c.displayName,
      built,
      appId: built ? '' : READY_SERVERS_APP,
      permission: built ? USE_PERMISSION : (systemScope(c.signIn).split('/').at(-1) ?? ''),
      environmentId: agentEnvironmentId,
      pieces,
      // People connect to a ready-made server in Copilot, which has an app of its own for that.
      callers: built || own ? [clientId, copilotClientId] : [clientId],
      proof: example ? { tool: example.proof.tool, args: example.proof.args } : null,
      ...(own
        ? {
            register: {
              name: nameInAgent365(c.system.url),
              url: own.ref,
              scope: demoScope,
              publisher: c.system.publisher,
              about: shorten(`${own.name} with made-up data, to try out with Copilot.`, 80),
              tools: c.tools.map(({ name, description }) => ({ name, description })),
              policyId: c.path === 'extended' ? extensionPolicyId : '',
            },
          }
        : {}),
    };
  }

  private async sharedWith(user: User, { audience, createdBy }: Plugin): Promise<string[]> {
    if (audience.kind === 'me') return [createdBy.upn];
    if (audience.kind === 'everyone') return [];
    return this.cloud.memberEmails(
      user,
      audience.groups.map((g) => g.id),
    );
  }

  /** Keeps what came out of a piece of work. */
  async finish(
    user: User,
    job: Job,
    { ok, error, result }: { ok: boolean; error: string; result: Result },
  ): Promise<void> {
    // Whatever these did is on the connection already.
    if (job.kind === 'server.open' || job.kind === 'server.close' || job.kind === 'studio.clear') return;
    if (job.kind === 'connector.create' || job.kind === 'network.test') {
      if (result.networkTest) await this.connections.networkTested(user, job.subjectId, result.networkTest);
      if (job.kind === 'connector.create' && ok && result.connectorId) {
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
    if (job.kind === 'plugin.withdraw') {
      if (ok) await this.withdrawn(user, plugin.id);
      else await this.save(user, plugin, 'Withdrew plugin: failed', error);
      return;
    }
    const at = new Date().toISOString();
    const note = (kind: string, title: string, detail = ''): Evidence[] =>
      [
        { at, by: user.name, kind, result: ok ? ('pass' as const) : ('fail' as const), title, detail },
        ...plugin.evidence,
      ].slice(0, 60);
    const next: Item = { ...plugin };
    if (result.titleId) next.titleId = result.titleId;
    if (result.appId) next.appId = result.appId;
    if (result.copilotId) next.copilotId = result.copilotId;
    if (result.shareLink) next.shareLink = result.shareLink;
    if (result.package) {
      next.package = { sha256: result.package.sha256, bytes: result.package.bytes, at };
      if (result.package.base64) await this.store.put('package', { id: plugin.id, base64: result.package.base64 });
    }
    if (job.kind === 'plugin.package') {
      next.evidence = note(
        'package',
        ok ? 'WIQD checked and packaged it' : 'WIQD could not package it',
        error || (result.detail ?? ''),
      );
      if (ok && next.state === 'draft') next.state = 'packaged';
    } else {
      next.evidence = note(
        'deploy',
        ok ? `WIQD deployed version ${plugin.version}` : 'WIQD could not deploy it',
        error || (result.detail ?? ''),
      );
      if (ok) {
        next.state = 'deployed';
        next.deployedVersion = plugin.version;
      }
    }
    const action = job.kind === 'plugin.package' ? 'Packaged plugin' : 'Deployed plugin';
    await this.save(user, next, ok ? action : `${action}: failed`, error);
  }

  /** Copilot doesn't have this plugin any more. */
  async withdrawn(user: User, id: string): Promise<void> {
    const plugin = await this.get(id);
    const at = new Date().toISOString();
    const evidence: Evidence[] = [
      { at, by: user.name, kind: 'withdraw', result: 'pass', title: 'WIQD withdrew it', detail: '' },
      ...plugin.evidence,
    ];
    const gone = { titleId: '', appId: '', copilotId: '', shareLink: '', deployedVersion: '' };
    await this.save(
      user,
      { ...plugin, ...gone, state: 'withdrawn', evidence: evidence.slice(0, 60) },
      'Withdrew plugin',
    );
  }
}
