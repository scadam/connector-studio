import { count } from '@studio/core';
import { adviceOf } from '@studio/microsoft';
import type { Doer, Parts } from './app.ts';
import type { User } from './auth.ts';
import type { Assignment, Result } from './plugins.ts';
import { sampleNetworkTest } from './sample-route.ts';
import type { Stored } from './store.ts';
import type { Starter } from './workbench.ts';
import { Steps } from './work/steps.ts';
import { titlesOf } from './work/worker.ts';

const BEAT = 700;
/** What the real steps run. */
const COMMANDS: Record<string, string> = {
  skills: 'wiqd plugin add skill',
  connections: 'wiqd plugin add connector',
  validate: 'wiqd plugin validate --mode source',
  package: 'wiqd plugin package --offline',
  'sign-in': 'oauth/register',
  deploy: 'wiqd plugin provision --env dev',
  share: 'wiqd plugin share --scope users',
  withdraw: 'wiqd plugin delete --title-id T_sample',
  create: 'wiqd connector add --input-file connector.json',
  network: "Microsoft's network test",
  build: 'MCPManagement: CreateMCPServer',
  register: 'externalMcpServers/add',
  check: 'tools/list',
};

/** Pretends to do the work, so people can watch a deployment without a tenant. */
export class SampleWorker implements Starter, Doer {
  private readonly parts: Parts;
  private line: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(parts: Parts) {
    this.parts = parts;
    parts.bench.starter = this;
  }

  watch() {
    return () => undefined;
  }

  async stop() {
    this.stopped = true;
  }

  start(user: User, job: Stored<'job'>): void {
    this.line = this.line.then(() => this.work(user, job)).catch(() => undefined);
  }

  private async work(user: User, job: Stored<'job'>): Promise<void> {
    const { store, plugins } = this.parts;
    let now: Stored<'job'> = { ...job, etag: undefined, state: 'running', startedAt: new Date().toISOString() };
    const save = async (change: Partial<Stored<'job'>>) => {
      now = { ...now, ...change };
      await store.put('job', now);
    };
    await save({});
    let result: Result = {};
    let error = '';
    try {
      const about = await plugins.assignment(user, job);
      const steps = new Steps(titlesOf(about), (list) => save({ steps: structuredClone(list) }));
      for (const { id } of steps.list) {
        const detail = id === 'share' && about.bundle ? sharedWith(about.bundle.share) : '';
        await steps.run(id, COMMANDS[id] ?? 'Microsoft Entra', () => this.pretend(user, id, about), detail);
        if (this.stopped) return;
      }
      result = {
        titleId: 'T_sample',
        appId: 'sample',
        connectorId: 'shared_sample',
        package: { sha256: 'sample', bytes: 12_288 },
        ...(about.network ? { networkTest: sampleNetworkTest(new Date().toISOString()) } : {}),
      };
    } catch (problem) {
      error = adviceOf(problem);
    }
    await plugins.finish(user, job, { ok: !error, error, result });
    await save({ state: error ? 'failed' : 'succeeded', error, finishedAt: new Date().toISOString() });
  }

  /** Some steps change a connection while they run. */
  private async pretend(user: User, step: string, { job, server }: Assignment): Promise<void> {
    const { connections } = this.parts;
    await new Promise((r) => setTimeout(r, BEAT));
    if (step === 'build') await connections.build(user, job.subjectId, {});
    if (step === 'check') await connections.opened(user, job.subjectId);
    if (step === 'consent' && server?.register) {
      const made = { name: `${server.register.name}_417`, appId: '90000000-0000-4000-8000-000000000098' };
      await connections.registered(user, job.subjectId, made);
    }
  }
}

const sharedWith = ({ scope, emails }: { scope: string; emails: string[] }) =>
  scope === 'tenant' ? 'Everyone' : count(emails.length, 'person', 'people');
