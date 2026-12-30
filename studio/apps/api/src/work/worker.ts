import { randomUUID } from 'node:crypto';
import type { Job, JobKind, JobStep, NetworkTest } from '@studio/core';
import { adviceOf, ARM, Fixable, GRAPH, POWER_PLATFORM_SCOPE, POWER_SCOPE } from '@studio/microsoft';
import type { Auth, User } from '../auth.ts';
import type { Config } from '../config.ts';
import type { Connections } from '../connections.ts';
import type { Assignment, Plugins, Result } from '../plugins.ts';
import type { Store, Stored } from '../store.ts';
import type { Starter, Workbench } from '../workbench.ts';
import { closeAll, closeServer, openServer, stepsFor } from './agent365.ts';
import { AsPerson } from './as-person.ts';
import { createManaged } from './managed.ts';
import { testNetwork } from './network-test.ts';
import { handlePlugin, withdraw } from './plugin.ts';
import type { Signing } from './signing.ts';
import { Steps } from './steps.ts';
import { type RunWiqd, withWiqd } from './wiqd.ts';

const TITLES: Record<JobKind, [string, string][]> = {
  'plugin.package': [
    ['skills', 'Add skills'],
    ['connections', 'Add connections'],
    ['validate', 'Check it'],
    ['package', 'Package it'],
  ],
  'plugin.deploy': [
    ['skills', 'Add skills'],
    ['connections', 'Add connections'],
    ['validate', 'Check it'],
    ['sign-in', 'Set up sign-in'],
    ['deploy', 'Deploy it'],
    ['share', 'Share it'],
  ],
  'plugin.withdraw': [['withdraw', 'Withdraw it']],
  'connector.create': [
    ['prepare', 'Check the details'],
    ['create', 'Create it at Microsoft'],
    ['return', 'Finish sign-in'],
  ],
  // They depend on the server. See stepsFor.
  'server.open': [],
  'server.close': [['close', 'Remove it at Microsoft']],
  'network.test': [['network', 'Test the way in']],
  'studio.clear': [
    ['plugins', 'Take the plugins out of Copilot'],
    ['servers', 'Remove its systems from Agent 365'],
  ],
};
/** Inside a private network, WIQD creates nothing until Cowork's environment has reached the system. */
const INSIDE: [string, string][] = [
  ['network', 'Test the way in'],
  ['prepare', 'Check the details'],
  ['create', "Create it in Cowork's environment"],
  ['return', 'Finish sign-in'],
];

export const titlesOf = ({ job, network, server }: Assignment): [string, string][] =>
  job.kind === 'connector.create' && network ? INSIDE : server ? stepsFor(server) : TITLES[job.kind];

const AGENT_TOOLS_SCOPE = 'ea9ffc3e-8a23-4a7d-836d-234d7c7565c1/.default';
/** What each kind of work needs at Microsoft. The tokens for it are fetched right away, while the sign-in is fresh. */
const NEEDS: Record<JobKind, string[]> = {
  'plugin.package': [],
  'plugin.deploy': [`${GRAPH}/.default`],
  'plugin.withdraw': [],
  'connector.create': [`${GRAPH}/.default`, POWER_SCOPE, POWER_PLATFORM_SCOPE],
  'server.open': [`${GRAPH}/.default`, `${ARM}/.default`, POWER_SCOPE, AGENT_TOOLS_SCOPE],
  'server.close': [`${GRAPH}/.default`, POWER_SCOPE, AGENT_TOOLS_SCOPE],
  'network.test': [POWER_PLATFORM_SCOPE],
  'studio.clear': [`${GRAPH}/.default`, POWER_SCOPE, AGENT_TOOLS_SCOPE],
};

/** WIQD needs a lot of memory, so it works on one thing at a time. Agent 365 can take half an hour and has its own line. */
const lineOf = (kind: JobKind) => (/^(plugin|connector|studio)/.test(kind) ? 'wiqd' : 'agent365');

/** After this long without a sign of life, the copy of the Studio that did the work is gone. */
const SILENT = 3 * 60_000;
const BEAT = 45_000;

/**
 * Does the work that takes longer than a request: it runs WIQD, and it makes things in Agent 365 and Power Platform.
 * Everything happens in the name of the person who asked for it, with that person's own rights.
 */
export class Worker implements Starter {
  /** This copy of the Studio. During an update there are two for a moment. */
  private readonly id = randomUUID();
  private readonly lines = new Map<string, Promise<void>>();
  private readonly mine = new Map<string, Stored<'job'>>();
  private readonly config: Config;
  private readonly store: Store;
  private readonly auth: Auth;
  private readonly plugins: Plugins;
  private readonly connections: Connections;
  private readonly signing: Signing;

  constructor(deps: {
    config: Config;
    store: Store;
    auth: Auth;
    bench: Workbench;
    plugins: Plugins;
    connections: Connections;
    signing: Signing;
  }) {
    this.config = deps.config;
    this.store = deps.store;
    this.auth = deps.auth;
    this.plugins = deps.plugins;
    this.connections = deps.connections;
    this.signing = deps.signing;
    deps.bench.starter = this;
  }

  /** Puts a piece of work in line. It returns at once, and people follow the work by its steps. */
  start(user: User, job: Stored<'job'>): void {
    const line = lineOf(job.kind);
    this.mine.set(job.id, job);
    const ready = Promise.allSettled(NEEDS[job.kind].map((scope) => this.auth.tokenFor(user, scope)));
    const before = this.lines.get(line) ?? Promise.resolve();
    const now = before
      .then(() => ready)
      .then(() => this.handle(user, job))
      // Nobody waits for this promise, and a job that can't be saved must not stop the line.
      .catch(() => undefined)
      .finally(() => this.mine.delete(job.id));
    this.lines.set(line, now);
  }

  /** Waits for everything that is in line. */
  async settled(): Promise<void> {
    await Promise.all(this.lines.values());
  }

  /** Ends work that nobody does any more, because the Studio was updated or started again meanwhile. */
  async sweep(): Promise<void> {
    const open = (await this.store.list('job')).filter((j) => j.state === 'queued' || j.state === 'running');
    for (const job of open) {
      const last = Date.parse(job.seenAt ?? job.startedAt ?? job.requestedAt);
      if (!this.mine.has(job.id) && Date.now() - last > SILENT) await this.interrupt(job);
    }
  }

  /** Tells people about unfinished work before this copy of the Studio stops. */
  async stop(): Promise<void> {
    await Promise.all([...this.mine.values()].map((job) => this.interrupt(job)));
  }

  private async interrupt(job: Stored<'job'>): Promise<void> {
    const error = 'The Studio was updated while it worked on this. Start it again.';
    const steps = job.steps.map((s) => (s.state === 'running' ? { ...s, state: 'failed' as const, detail: error } : s));
    await this.store
      .put('job', { ...job, etag: undefined, state: 'failed', error, steps, finishedAt: new Date().toISOString() })
      .catch(() => undefined);
  }

  /** Looks for abandoned work every minute, and shows that this copy's own work is still going on. */
  watch(): () => void {
    const look = setInterval(() => void this.sweep().catch(() => undefined), 60_000);
    const beat = setInterval(() => {
      for (const job of this.mine.values()) void this.save(job.id, {}).catch(() => undefined);
    }, BEAT);
    void this.sweep().catch(() => undefined);
    return () => {
      clearInterval(look);
      clearInterval(beat);
    };
  }

  private saving: Promise<unknown> = Promise.resolve();

  /** One report after another, so an older one can't undo a newer one. Only this copy changes the job meanwhile. */
  private save(id: string, change: Partial<Job>): Promise<void> {
    const next = this.saving.then(async () => {
      const job = this.mine.get(id);
      if (!job) return;
      const saved = { ...job, ...change, etag: undefined, seenAt: new Date().toISOString() };
      this.mine.set(id, saved);
      await this.store.put('job', saved);
    });
    this.saving = next.catch(() => undefined);
    return next;
  }

  private async handle(user: User, job: Stored<'job'>): Promise<void> {
    const at = new Date().toISOString();
    await this.save(job.id, { state: 'running', runner: this.id, startedAt: at });
    let steps: JobStep[] = [];
    let result: Result = {};
    let error = '';
    try {
      const assignment = await this.plugins.assignment(user, job);
      const shown = new Steps(titlesOf(assignment), (list) => this.save(job.id, { steps: structuredClone(list) }));
      steps = shown.list;
      result = await this.work(new AsPerson(this.auth, user), assignment, shown, (test) => (result = test));
    } catch (problem) {
      error = adviceOf(problem).slice(0, 4000);
    }
    const finishedAt = new Date().toISOString();
    // What the work was about comes first, so nobody sees a finished job next to an old state.
    await this.plugins.finish(user, job, { ok: !error, error, result }).catch((problem: unknown) => {
      error ||= adviceOf(problem).slice(0, 4000);
    });
    await this.save(job.id, { state: error ? 'failed' : 'succeeded', error, steps, finishedAt });
  }

  private async work(
    me: AsPerson,
    { job, bundle, connector, server, close, network, titleId }: Assignment,
    steps: Steps,
    /** Keeps what the network test found, also when the rest fails. */
    keep: (result: Result) => void,
  ): Promise<Result> {
    let tested: { networkTest?: NetworkTest } = {};
    if (network) {
      await steps.run('network', "Microsoft's network test", async () => {
        const networkTest = await testNetwork(me, network);
        tested = { networkTest };
        keep(tested);
        if (networkTest.problem) throw new Fixable(networkTest.problem);
      });
    }
    switch (job.kind) {
      case 'plugin.package':
      case 'plugin.deploy': {
        const { kind } = job;
        return this.wiqd(kind === 'plugin.deploy', (wiqd, folder) =>
          handlePlugin(me, wiqd, folder, kind, bundle!, steps),
        );
      }
      case 'plugin.withdraw':
        return this.wiqd(true, (wiqd) => withdraw(wiqd, titleId!, steps));
      case 'connector.create': {
        const made = await this.wiqd(true, (wiqd, folder) => createManaged(me, wiqd, folder, connector!, steps));
        return { ...made, ...tested };
      }
      case 'server.open':
        return openServer(me, this.connections, server!, steps);
      case 'server.close':
        return closeServer(me, close!, steps);
      case 'network.test':
        return tested;
      case 'studio.clear':
        return this.clear(me, steps);
    }
  }

  private async wiqd<T>(needed: boolean, work: (wiqd: RunWiqd, folder: string) => Promise<T>): Promise<T> {
    return withWiqd(await this.signing.settingsFor(needed), work);
  }

  /** Takes everything back that would stay at Microsoft when somebody deletes the Studio. */
  private async clear(me: AsPerson, steps: Steps): Promise<Result> {
    const deployed = (await this.store.list('plugin')).filter((p) => p.state === 'deployed');
    if (deployed.length) {
      await steps.run('plugins', 'wiqd plugin delete', (say) =>
        this.wiqd(true, async (wiqd) => {
          for (const plugin of deployed) {
            say(plugin.name);
            await wiqd(['plugin', 'delete', '--title-id', plugin.titleId, '--yes']);
            await this.plugins.withdrawn(me.user, plugin.id);
          }
        }),
      );
    } else await steps.run('plugins', 'None left', async () => undefined);
    await steps.run('servers', 'externalMcpServers/delete', (say) =>
      closeAll(me, this.connections, this.config.coworkEnvironmentId, say),
    );
    return {};
  }
}
