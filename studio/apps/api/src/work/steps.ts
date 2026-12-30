import type { JobStep } from '@studio/core';
import { adviceOf } from '@studio/microsoft';

/** The stages that a person sees while something is made at Microsoft. Each one shows the command it runs. */
export class Steps {
  readonly list: JobStep[];
  private readonly send: (steps: JobStep[]) => Promise<void>;

  constructor(titles: [id: string, title: string][], send: (steps: JobStep[]) => Promise<void>) {
    this.list = titles.map(([id, title]) => ({ id, title, state: 'waiting', command: '', detail: '', at: null }));
    this.send = send;
  }

  /** Runs one stage, which can say how it goes. `done` is what a person should know once it has worked. */
  async run<T>(
    id: string,
    command: string,
    work: (say: (detail: string) => void) => Promise<T>,
    done = '',
  ): Promise<T> {
    const step = this.list.find((s) => s.id === id);
    if (!step) throw new Error(`Unknown step ${id}`);
    const set = async (state: JobStep['state'], detail = '') => {
      Object.assign(step, { state, command, detail: detail.slice(0, 4000), at: new Date().toISOString() });
      // Losing one progress report is harmless. The final result is what counts.
      await this.send(this.list).catch(() => undefined);
    };
    await set('running');
    try {
      const result = await work((detail) => void set('running', detail));
      await set('done', done);
      return result;
    } catch (error) {
      for (const later of this.list.slice(this.list.indexOf(step) + 1)) later.state = 'skipped';
      await set('failed', adviceOf(error));
      throw error;
    }
  }
}
