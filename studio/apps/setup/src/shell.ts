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

/** Deletes a temporary folder. Windows can hold on to one for a moment, and tidying up must never fail the work. */
export function discard(folder: string): void {
  try {
    rmSync(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  } catch {
    // The system clears its temporary folder later.
  }
}
