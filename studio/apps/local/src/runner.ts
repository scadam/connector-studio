import { hostname } from 'node:os';
import type { Job, JobStep, NetworkTest, PluginBundle } from '@studio/core';
import { closeServer, type Closing, openServer, type ServerTarget, stepsFor } from './agent365.ts';
import type { Azure } from './azure.ts';
import { START } from './home.ts';
import { StudioApi, StudioError } from './hosted.ts';
import { type NetworkTarget, testNetwork } from './network.ts';
import { messageOf, pause, SetupError } from './shell.ts';
import { findWiqd, wiqd } from './tools.ts';
import { createManaged, handlePlugin, type ManagedConnector, type Outcome, Steps, withdraw } from './wiqd.ts';

interface Assignment {
  job: Job;
  bundle?: PluginBundle;
  connector?: ManagedConnector;
  /** Set when the work is about a server in Agent 365. */
  server?: ServerTarget;
  /** Set when something has to go at Microsoft. */
  close?: Closing;
  /** Set when the work is about a connection that runs inside the customer's network. */
  network?: NetworkTarget;
  titleId?: string;
}

export interface RunnerView {
  state: 'off' | 'ready' | 'working' | 'offline';
  /** What it is doing, or why it can't. */
  detail: string;
  steps: JobStep[];
  recent: { name: string; kind: string; ok: boolean; at: string; error: string }[];
}

const TITLES: Record<Job['kind'], [string, string][]> = {
  'plugin.package': [
    ['create', 'Create the project'],
    ['skills', 'Add skills'],
    ['connections', 'Add connections'],
    ['validate', 'Check it'],
    ['package', 'Package it'],
  ],
  'plugin.deploy': [
    ['create', 'Create the project'],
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
  'catalog.sync': [['list', 'Read the catalog']],
};
/** Inside a private network, WIQD creates nothing until Cowork's environment has reached the system. */
const INSIDE: [string, string][] = [
  ['network', 'Test the way in'],
  ['prepare', 'Check the details'],
  ['create', "Create it in Cowork's environment"],
  ['return', 'Finish sign-in'],
];

/**
 * Does the Studio's WIQD work on this PC, under the person's own sign-in. The hosted Studio only asks for work: it never
 * holds a copy of WIQD, a client secret or the person's Microsoft 365 sign-in.
 */
export class Runner {
  view: RunnerView = { state: 'off', detail: '', steps: [], recent: [] };
  private readonly azure: Azure;
  private api: StudioApi | null = null;
  private round = 0;

  constructor(azure: Azure) {
    this.azure = azure;
  }

  start(api: StudioApi): void {
    if (this.api?.url === api.url && this.view.state !== 'off') return;
    this.api = api;
    this.view = { ...this.view, state: 'ready', detail: '' };
    void this.loop(++this.round, api);
  }

  stop(): void {
    this.round++;
    this.api = null;
    this.view = { ...this.view, state: 'off', detail: '', steps: [] };
  }

  private async loop(round: number, api: StudioApi): Promise<void> {
    while (round === this.round) {
      let wait = 5000;
      try {
        const version = (await findWiqd())?.version ?? '';
        const pc = { machine: hostname(), wiqd: version, start: START };
        const work = await api.call<Assignment | null>('POST', '/jobs/claim', pc);
        if (round !== this.round) return;
        if (work) {
          await this.handle(api, work);
          wait = 500;
        } else {
          this.view = { ...this.view, state: 'ready', detail: '' };
        }
      } catch (error) {
        const detail = error instanceof StudioError ? error.message : "The Studio can't be reached right now.";
        this.view = { ...this.view, state: 'offline', detail };
        wait = 15_000;
      }
      await pause(wait);
    }
  }

  private async handle(api: StudioApi, assignment: Assignment): Promise<void> {
    const { job, bundle, connector, server, close, network, titleId } = assignment;
    const machine = hostname();
    const titles = job.kind === 'connector.create' && network ? INSIDE : server ? stepsFor(server) : TITLES[job.kind];
    const steps = new Steps(titles, async (list) => {
      this.view = { ...this.view, steps: list };
      await api.call('POST', `/jobs/${job.id}/progress`, { machine, steps: list });
    });
    this.view = { ...this.view, state: 'working', detail: job.subjectName, steps: steps.list };
    let result: Outcome | { catalog: unknown[] } = {};
    let error = '';
    let networkTest: NetworkTest | undefined;
    try {
      if (network) {
        await steps.run('network', "Microsoft's network test", async () => {
          networkTest = await testNetwork(this.azure, network);
          if (networkTest.problem) throw new SetupError(networkTest.problem);
        });
      }
      if ((job.kind === 'plugin.package' || job.kind === 'plugin.deploy') && bundle) {
        result = await handlePlugin(this.azure, job.kind, bundle, steps);
      } else if (job.kind === 'plugin.withdraw' && titleId) {
        result = await withdraw(titleId, steps);
      } else if (job.kind === 'connector.create' && connector) {
        result = await createManaged(this.azure, connector, steps);
      } else if (job.kind === 'server.open' && server) {
        result = await openServer(this.azure, api, server, steps);
      } else if (job.kind === 'server.close' && close) {
        result = await closeServer(this.azure, close, steps);
      } else if (job.kind === 'catalog.sync') {
        result = { catalog: await steps.run('list', 'wiqd connector list', readCatalog) };
      }
    } catch (problem) {
      error = messageOf(problem).slice(0, 4000);
    }
    await api.call('POST', `/jobs/${job.id}/finish`, {
      machine,
      ok: !error,
      error,
      steps: steps.list,
      result: { ...result, ...(networkTest ? { networkTest } : {}) },
    });
    const entry = { name: job.subjectName, kind: job.kind, ok: !error, at: new Date().toISOString(), error };
    this.view = { state: 'ready', detail: '', steps: [], recent: [entry, ...this.view.recent].slice(0, 5) };
  }
}

async function readCatalog(): Promise<unknown[]> {
  type Entry = Record<string, unknown>;
  const data = await wiqd<{ connectors?: Entry[]; items?: Entry[] }>(['connector', 'list']);
  const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');
  return (data.connectors ?? data.items ?? []).map((c) => ({
    id: text(c.selector ?? c.id, 300),
    title: text(c.displayName ?? c.title, 300),
    description: text(c.description, 1000),
    publisher: text(c.publisher, 200),
    type: text(c.kind ?? c.type, 100),
    status: text(c.status, 100),
  }));
}
