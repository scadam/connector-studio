import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { STUDIO } from './home.ts';
import { pause, run, SetupError } from './shell.ts';
import { npm } from './tools.ts';

let running: { server: ChildProcess; url: string } | null = null;

/**
 * Opens the Studio with made-up data, so anyone can look around before they decide. It answers only on this PC, has no
 * sign-in, and refuses to start with the settings of a real tenant.
 */
export async function startSample(): Promise<string> {
  if (running?.server.exitCode === null) return running.url;
  const installed = join(STUDIO, 'node_modules/.package-lock.json');
  const wanted = join(STUDIO, 'package-lock.json');
  if (!existsSync(installed) || statSync(installed).mtimeMs < statSync(wanted).mtimeMs) {
    await prepare(['ci', '--no-audit', '--no-fund'], "The Studio's parts couldn't be downloaded.");
  }
  await prepare(['run', 'build'], "The Studio couldn't be built.");

  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['apps/api/dist/server.mjs'], {
    cwd: STUDIO,
    env: { ...process.env, STUDIO_MODE: 'sample', PORT: String(port), WEB_ROOT: join(STUDIO, 'apps/web/dist') },
    stdio: 'ignore',
    windowsHide: true,
  });
  running = { server, url };
  for (let tries = 0; tries < 50 && server.exitCode === null; tries++) {
    const up = await fetch(`${url}/healthz`).then(
      (r) => r.ok,
      () => false,
    );
    if (up) return url;
    await pause(200);
  }
  stopSample();
  throw new SetupError("The Studio with made-up data didn't start.");
}

export function stopSample(): void {
  running?.server.kill();
  running = null;
}

async function prepare(args: string[], problem: string): Promise<void> {
  const { code, out, err } = await run(npm(), args, { cwd: STUDIO, timeoutMs: 600_000 });
  if (code !== 0) throw new SetupError(`${problem} ${(err || out).trim().slice(-300)}`);
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
