/** A problem that a person can fix, with what to do about it. */
export class Fixable extends Error {
  readonly fix: string;
  constructor(message: string, fix = '') {
    super(message);
    this.name = 'Fixable';
    this.fix = fix;
  }
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The same with what to do about it, for places that have room for one text only. */
export const adviceOf = (error: unknown) =>
  error instanceof Fixable && error.fix ? `${error.message} ${error.fix}` : messageOf(error);

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Tries again while a change spreads through Azure or Microsoft Entra, which can take minutes. Throws the last error
 * once time is up, or at once when `worth` says that waiting won't help.
 */
export async function patiently<T>(
  work: () => Promise<T>,
  options: { minutes?: number; every?: number; worth?: (error: unknown) => boolean; onWait?: () => void } = {},
): Promise<T> {
  const until = Date.now() + (options.minutes ?? 2) * 60_000;
  for (;;) {
    try {
      return await work();
    } catch (error) {
      if (Date.now() > until || options.worth?.(error) === false) throw error;
      options.onWait?.();
      await pause(options.every ?? 5000);
    }
  }
}

/** Finds the JSON in output that may have notices printed around it. */
export function readJson<T>(text: string): T | null {
  for (const candidate of [text, text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)]) {
    try {
      return JSON.parse(candidate) as T;
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}
