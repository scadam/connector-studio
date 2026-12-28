import { hostname } from 'node:os';
import type { Job, JobStep, PluginBundle } from '@studio/core';
import type { Azure } from './azure.ts';
import { StudioApi, StudioError } from './hosted.ts';
import { messageOf, pause } from './shell.ts';
import { findWiqd, wiqd } from './tools.ts';
import { createManaged, handlePlugin, type ManagedConnector, type Outcome, Steps, withdraw } from './wiqd.ts';

interface Assignment {
  job: Job;
  bundle?: PluginBundle;
  connector?: ManagedConnector;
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
    ['create', 'Create it in Agent 365'],
    ['return', 'Finish sign-in'],
  ],
  'catalog.sync': [['list', 'Read the catalog']],
};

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
        const work = await api.call<Assignment | null>('POST', '/jobs/claim', { machine: hostname(), wiqd: version });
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

  private async handle(api: StudioApi, { job, bundle, connector, titleId }: Assignment): Promise<void> {
    const machine = hostname();
    const steps = new Steps(TITLES[job.kind], async (list) => {
      this.view = { ...this.view, steps: list };
      await api.call('POST', `/jobs/${job.id}/progress`, { machine, steps: list });
    });
    this.view = { ...this.view, state: 'working', detail: job.subjectName, steps: steps.list };
    let result: Outcome | { catalog: unknown[] } = {};
    let error = '';
    try {
      if ((job.kind === 'plugin.package' || job.kind === 'plugin.deploy') && bundle) {
        result = await handlePlugin(this.azure, job.kind, bundle, steps);
      } else if (job.kind === 'plugin.withdraw' && titleId) {
        result = await withdraw(titleId, steps);
      } else if (job.kind === 'connector.create' && connector) {
        result = await createManaged(this.azure, connector, steps);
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
      result,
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
