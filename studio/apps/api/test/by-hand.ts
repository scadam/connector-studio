import type { Doer, Parts } from '../src/app.ts';
import type { User } from '../src/auth.ts';
import type { Result } from '../src/plugins.ts';
import type { Stored } from '../src/store.ts';
import type { Starter } from '../src/workbench.ts';

/** Leaves the longer work to the test: it takes a job, looks at what it is about, and says how it ended. */
export class ByHand implements Starter, Doer {
  readonly parts: Parts;
  private readonly line: { user: User; job: Stored<'job'> }[] = [];

  constructor(parts: Parts) {
    this.parts = parts;
    parts.bench.starter = this;
  }

  watch() {
    return () => undefined;
  }

  async stop() {}

  start(user: User, job: Stored<'job'>): void {
    this.line.push({ user, job });
  }

  async take() {
    const next = this.line.shift();
    if (!next) return null;
    const { user, job } = next;
    const { plugins, store } = this.parts;
    const done = async (result: Result = {}, error = '') => {
      await plugins.finish(user, job, { ok: !error, error, result });
      await store.put('job', { ...job, etag: undefined, state: error ? 'failed' : 'succeeded', error });
    };
    return { ...(await plugins.assignment(user, job)), user, done };
  }
}

/** Says that WIQD has its sign-in, as after setup. */
export const signedIn = (store: Parts['store']) =>
  store.put('signing', {
    id: 'current',
    account: 'admin@contoso.com',
    by: 'Admin',
    at: new Date().toISOString(),
    until: new Date(Date.now() + 86_400_000).toISOString(),
  });
