import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Fixable, messageOf, readJson } from '@studio/microsoft';

/** Runs one command of WIQD and returns what it answered. */
export type RunWiqd = <T>(args: string[], options?: { env?: Record<string, string>; timeoutMs?: number }) => Promise<T>;

export interface WiqdSettings {
  /** WIQD's own program. The image has it. */
  script: string;
  tenantId: string;
  /** What `wiqd auth token get` gave a person. Without it, WIQD can still make packages. */
  signIn: string;
}

/**
 * Lends WIQD to some work, together with an empty folder. It runs in the mode that Microsoft made for pipelines:
 * https://microsoft.github.io/wiqd/getting-started/ci-cd-authentication/. It gets its own sign-in and nothing else, so
 * it can't use the identity of the Studio. Whatever it writes is gone afterwards.
 */
export async function withWiqd<T>(
  settings: WiqdSettings,
  work: (wiqd: RunWiqd, folder: string) => Promise<T>,
): Promise<T> {
  const place = mkdtempSync(join(tmpdir(), 'studio-wiqd-'));
  const [home, folder] = [join(place, 'home'), join(place, 'work')];
  mkdirSync(home);
  mkdirSync(folder);
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    HOME: home,
    USERPROFILE: home,
    TMPDIR: place,
    ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
    ...(settings.signIn
      ? { CI_ENABLED: 'true', M365_TENANT_ID: settings.tenantId, M365_REFRESH_TOKEN: settings.signIn }
      : {}),
  };
  const wiqd: RunWiqd = async <R>(args: string[], options: { env?: Record<string, string>; timeoutMs?: number } = {}) =>
    readWiqd<R>(
      await run(settings.script, [...args, '--json', '--no-banner'], {
        cwd: folder,
        env: { ...env, ...options.env },
        timeoutMs: options.timeoutMs ?? 300_000,
      }),
    );
  try {
    // An administrator agreed to these terms for the Studio. See Signing.
    await wiqd(['eula', 'accept', 'wiqd', '--yes']);
    return await work(wiqd, folder);
  } finally {
    await rm(place, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  }
}

interface Result {
  code: number;
  out: string;
  err: string;
}

/** Runs a script with Node and without a shell, so nothing inside an argument can ever be read as a command. */
function run(
  script: string,
  args: string[],
  { timeoutMs, ...options }: { cwd: string; env: Record<string, string>; timeoutMs: number },
): Promise<Result> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], {
      ...options,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: timeoutMs,
      windowsHide: true,
    });
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8').on('data', (text: string) => (out += text));
    child.stderr.setEncoding('utf8').on('data', (text: string) => (err += text));
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (signal) err += `\nStopped after ${Math.round(timeoutMs / 1000)} seconds.`;
      resolve({ code: code ?? 1, out, err });
    });
  });
}

/** What WIQD says when its sign-in no longer counts, for example after a new password or after 90 days. */
const SIGN_IN_ENDED = /^(AUTH_REQUIRED|RefreshToken\w+)$/;

/** WIQD reports problems as JSON too, so its own words reach the person. */
export function readWiqd<T>(result: Result): T {
  type Answer = { status?: string; data?: T; error?: { message?: string; code?: string; suggestion?: string } };
  const answer = readJson<Answer>(result.out) ?? readJson<Answer>(result.err);
  if (result.code === 0 && answer?.status !== 'error') return (answer?.data ?? {}) as T;
  const { code = '', suggestion } = answer?.error ?? {};
  if (SIGN_IN_ENDED.test(code)) {
    throw new Fixable("WIQD's sign-in has ended.", 'An administrator can give the Studio a new one under Settings.');
  }
  // When a service of Microsoft's is busy, WIQD adds the whole page that it got.
  const message = answer?.error?.message?.replace(/\s*data: "?<(!doctype|html)[\s\S]*$/i, '');
  const plain = `${result.err}\n${result.out}`.trim().split(/\r?\n/).slice(-6).join('\n');
  throw new Fixable(message ? `${message}${code ? ` (${code})` : ''}` : plain || 'WIQD stopped.', suggestion ?? '');
}

/** Whether one of Microsoft's services was only busy, so that the same work can go well a moment later. */
export const isBusy = (error: unknown): boolean => /status code (429|50[234])\b/i.test(messageOf(error));

/** Who WIQD's sign-in belongs to, or an empty string. */
export async function wiqdAccount(wiqd: RunWiqd): Promise<string> {
  type Provider = { provider: string; status: string; detail?: string };
  const { providers = [] } = await wiqd<{ providers?: Provider[] }>(['auth', 'status']);
  const core = providers.find((p) => /Microsoft 365/i.test(p.provider));
  return core?.status === 'signed in' ? (core.detail ?? '') : '';
}
