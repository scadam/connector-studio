import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';

export interface Command {
  file: string;
  /** Arguments that always come first, such as the script that Node should run. */
  args: string[];
}

export interface Result {
  code: number;
  out: string;
  err: string;
}

export interface RunOptions {
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
}

/** A problem that a person can fix, with what to do about it. */
export class SetupError extends Error {
  readonly fix: string;
  constructor(message: string, fix = '') {
    super(message);
    this.name = 'SetupError';
    this.fix = fix;
  }
}

/** Runs a program without a shell, so nothing inside an argument can ever be read as a command. */
export function run(command: Command, args: string[] = [], options: RunOptions = {}): Promise<Result> {
  return new Promise((resolve, reject) => {
    const limit = options.timeoutMs ?? 120_000;
    const child = spawn(command.file, [...command.args, ...args], {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: limit,
      windowsHide: true,
    });
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8').on('data', (text: string) => (out += text));
    child.stderr.setEncoding('utf8').on('data', (text: string) => (err += text));
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (signal) err += `\nStopped after ${Math.round(limit / 1000)} seconds.`;
      resolve({ code: code ?? 1, out, err });
    });
  });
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

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Deletes a temporary folder. Windows can hold on to one for a moment, and tidying up must never fail the work. */
export function discard(folder: string): void {
  try {
    rmSync(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  } catch {
    // The system clears its temporary folder later.
  }
}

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

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
