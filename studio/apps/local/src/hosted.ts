import type { Client, Connection, Job, Plugin, Rules, Workspace } from '@studio/core';
import { buildWorkspace, readOrder } from '../../../packages/core/src/build.ts';
import { exampleName, exampleOf } from '../../../packages/core/src/examples.ts';
import { recipeOf } from '../../../packages/core/src/recipes.ts';
import type { Azure } from './azure.ts';
import { patiently, pause, SetupError } from './shell.ts';

/** Talks to the hosted Studio as the signed-in person, through the same API that its web page uses. */
export class StudioApi {
  readonly url: string;
  private readonly azure: Azure;
  private readonly scope: string;

  constructor(azure: Azure, url: string, clientId: string) {
    this.azure = azure;
    this.url = url.replace(/\/$/, '');
    this.scope = `api://${clientId}/access_as_user`;
  }

  async call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    const response = await fetch(`${this.url}/api${path}`, {
      method,
      headers: {
        authorization: `Bearer ${await this.azure.token(this.scope)}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(280_000),
    });
    if (response.status === 204) return null as T;
    type Refusal = { error?: string; message?: string; link?: string };
    const answer = (await response.json().catch(() => ({}))) as T & Refusal;
    if (!response.ok) {
      const { error = '', message = `The Studio answered ${response.status}.`, link = '' } = answer;
      throw new StudioError(response.status, message, error, link);
    }
    return answer;
  }

  /** A token for the demo system itself, so the Studio can read its tools once. */
  tokenFor(scope: string): Promise<string> {
    return this.azure.token(scope);
  }

  /**
   * Waits until this version of the Studio answers and knows this person as an administrator. During an update the
   * previous version keeps answering until the new one has taken over, so one good answer isn't enough.
   */
  async ready(version: string, onProgress: (detail: string) => void): Promise<void> {
    onProgress('Waiting for the Studio to start');
    let agreed = 0;
    await patiently(
      async () => {
        const response = await fetch(`${this.url}/healthz`, { signal: AbortSignal.timeout(10_000) });
        if (!response.ok) throw new Error(`The Studio answered ${response.status}.`);
        const running = (await response.json()) as { version?: string };
        agreed = running.version === version ? agreed + 1 : 0;
        if (agreed < 3) throw new Error('The new version of the Studio has not taken over yet.');
      },
      { minutes: 8, every: 2000 },
    );
    onProgress('Signing in to the Studio');
    await patiently(
      async () => {
        const { rights } = await this.call<{ rights: string[] }>('GET', '/me');
        if (!rights.includes('admin')) throw new Error('Your administrator role is not active yet.');
      },
      {
        minutes: 8,
        every: 15_000,
        onWait: () => {
          onProgress('Waiting for your administrator role');
          // A token made before the role existed never gains it, so ask for a new one.
          void this.azure.token(this.scope, true).catch(() => undefined);
        },
      },
    );
  }
}

export class StudioError extends Error {
  readonly status: number;
  /** What kind of problem it is, and a page that solves it, where there is one. */
  readonly code: string;
  readonly link: string;
  constructor(status: number, message: string, code = '', link = '') {
    super(message);
    this.name = 'StudioError';
    this.status = status;
    this.code = code;
    this.link = link;
  }
}

/** What the demo business system calls itself, and its copy that only the private network can reach. */
const contoso = exampleOf('contoso')!;
export const DEMO = {
  name: contoso.name,
  privateName: exampleName(contoso, { path: 'registered', inside: true }),
};

/** A demo tenant usually has one administrator, who has to approve their own work. Only a new Studio is set that way. */
export async function welcome(api: StudioApi): Promise<void> {
  const rules = await api.call<Rules>('GET', '/rules');
  const existing = await api.call<Connection[]>('GET', '/connections');
  if (!existing.length && rules.separateApprover)
    await api.call('PUT', '/rules', { ...rules, separateApprover: false });
}

/** Whether the Studio has the standard demo. Null when it is too old to say. */
export const hasStandardDemo = (api: StudioApi): Promise<boolean | null> =>
  api.call<Workspace[]>('GET', '/workspaces').then(
    (all) => all.some((w) => w.recipe === 'standard'),
    () => null,
  );

/**
 * Creates the standard demo, or adds what it still lacks. People can do the same in the Studio, at the click of a
 * button. A problem with one system doesn't stop the others.
 */
export async function createStandardDemo(
  api: StudioApi,
  onProgress: (detail: string) => void,
): Promise<{ workspace: Workspace; problems: string[]; waiting: number }> {
  const client: Client = {
    call: (...request) => api.call(...request),
    tokenFor: (scope) => api.tokenFor(scope),
    pause,
  };
  const order = await readOrder(client, recipeOf('standard')!);
  const { workspace, tasks } = await buildWorkspace(client, { ...order, own: true, patience: 12 }, (all) => {
    const done = all.filter((t) => t.state !== 'waiting' && t.state !== 'running').length;
    const now = all.find((t) => t.state === 'running');
    onProgress(`${done} of ${all.length}${now ? `: ${now.name}` : ''}`);
  });
  return {
    workspace,
    problems: tasks.filter((t) => t.state === 'failed').map((t) => `${t.name}: ${t.detail}`),
    waiting: tasks.filter((t) => t.state === 'skipped').length,
  };
}

/** Waits for this PC's WIQD to finish something that the Studio asked for. */
async function finished(api: StudioApi, id: string, onProgress: (detail: string) => void): Promise<void> {
  for (let i = 0; i < 300; i++) {
    await pause(3000);
    const job = (await api.call<Job[]>('GET', '/jobs')).find((j) => j.id === id);
    if (job?.state === 'succeeded') return;
    if (job?.state === 'failed' || job?.state === 'cancelled') {
      throw new SetupError(job.error || 'WIQD stopped.', 'Try again from the Studio.');
    }
    onProgress(job?.steps.find((s) => s.state === 'running')?.title ?? 'Waiting for WIQD');
  }
  throw new SetupError('WIQD took too long.', 'The Studio shows where it stopped.');
}

/** Takes every plugin out of Microsoft 365 before the systems behind them disappear. */
export async function withdrawAll(api: StudioApi, onProgress: (detail: string) => void): Promise<void> {
  const deployed = (await api.call<Plugin[]>('GET', '/plugins')).filter((p) => p.state === 'deployed');
  for (const plugin of deployed) {
    onProgress(plugin.name);
    const job = await api.call<Job>('POST', `/plugins/${plugin.id}/withdraw`, {});
    await finished(api, job.id, () => onProgress(plugin.name));
  }
}
