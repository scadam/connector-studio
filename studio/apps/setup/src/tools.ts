import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { Fixable, messageOf, readJson } from '../../../packages/microsoft/src/index.ts';
import { type Command, run, type RunOptions } from './shell.ts';

const windows = process.platform === 'win32';

function onPath(name: string): string {
  for (const folder of (process.env.PATH ?? '').split(delimiter)) {
    if (folder && existsSync(join(folder, name))) return join(folder, name);
  }
  return '';
}

/** Runs the Azure CLI through its own Python on Windows, because az.cmd breaks arguments that contain & or |. */
export function findAz(): Command | null {
  if (windows) {
    const cmd = onPath('az.cmd');
    const homes = [
      ...(cmd ? [dirname(dirname(cmd))] : []),
      'C:\\Program Files\\Microsoft SDKs\\Azure\\CLI2',
      'C:\\Program Files (x86)\\Microsoft SDKs\\Azure\\CLI2',
    ];
    const python = homes.map((h) => join(h, 'python.exe')).find((p) => existsSync(p));
    return python ? { file: python, args: ['-X', 'utf8', '-IBm', 'azure.cli'] } : null;
  }
  const file = onPath('az') || ['/opt/homebrew/bin/az', '/usr/local/bin/az', '/usr/bin/az'].find((p) => existsSync(p));
  return file ? { file, args: [] } : null;
}

export async function azVersion(): Promise<string> {
  const az = findAz();
  if (!az) return '';
  const { out } = await run(az, ['version', '--output', 'json']);
  return readJson<{ 'azure-cli'?: string }>(out)?.['azure-cli'] ?? '';
}

/** PowerShell 7. Windows comes with an older version, which can't run Microsoft's admin module. */
export function findPwsh(): Command | null {
  const usual = windows
    ? ['C:\\Program Files\\PowerShell\\7\\pwsh.exe']
    : ['/opt/homebrew/bin/pwsh', '/usr/local/bin/pwsh', '/usr/bin/pwsh'];
  const file = onPath(windows ? 'pwsh.exe' : 'pwsh') || usual.find((p) => existsSync(p));
  // The module isn't signed. This allows it for one run and changes nothing on the PC.
  return file ? { file, args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'] } : null;
}

export function npm(): Command {
  const node = dirname(process.execPath);
  const script = [
    join(node, 'node_modules/npm/bin/npm-cli.js'),
    join(node, '../lib/node_modules/npm/bin/npm-cli.js'),
  ].find((p) => existsSync(p));
  return script ? { file: process.execPath, args: [script] } : { file: onPath('npm') || 'npm', args: [] };
}

interface Wiqd extends Command {
  version: string;
}

let known: Wiqd | null = null;

/** WIQD on this PC. Setup only needs it to make the sign-in that the Studio gets. */
export async function findWiqd(): Promise<Wiqd | null> {
  if (known && existsSync(known.args[0] ?? '')) return known;
  const { out } = await run(npm(), ['root', '--global']).catch(() => ({ out: '' }));
  const folder = join(out.trim(), '@microsoft', 'wiqd');
  if (!out.trim() || !existsSync(join(folder, 'package.json'))) return null;
  const { bin, version } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as {
    bin: string | Record<string, string>;
    version: string;
  };
  const script = typeof bin === 'string' ? bin : bin.wiqd;
  known = script ? { file: process.execPath, args: [join(folder, script)], version } : null;
  return known;
}

async function wiqd<T>(args: string[], options: RunOptions = {}): Promise<T> {
  const command = await findWiqd();
  if (!command) throw new Fixable('WIQD is not installed.');
  const result = await run(command, [...args, '--json', '--no-banner'], options);
  type Answer = { status?: string; data?: T; error?: { message?: string } };
  const answer = readJson<Answer>(result.out) ?? readJson<Answer>(result.err);
  if (result.code === 0 && answer?.status !== 'error') return (answer?.data ?? {}) as T;
  throw new Fixable(answer?.error?.message ?? (result.err.trim().slice(-300) || 'WIQD stopped.'));
}

export async function wiqdTermsAccepted(): Promise<boolean> {
  type Status = { wiqd?: { state?: string } };
  const status = await wiqd<Status>(['eula', 'status']).catch(() => ({}) as Status);
  return status.wiqd?.state === 'accepted';
}

export const acceptWiqdTerms = () => wiqd(['eula', 'accept', 'wiqd', '--yes']);

/** Who a sign-in for pipelines belongs to. WIQD keeps nothing of it. */
export async function ownerOfSignIn(signIn: string, tenantId: string): Promise<string> {
  type Provider = { provider: string; status: string; detail?: string };
  const { providers = [] } = await wiqd<{ providers?: Provider[] }>(['auth', 'status'], {
    env: { CI_ENABLED: 'true', M365_TENANT_ID: tenantId, M365_REFRESH_TOKEN: signIn },
  }).catch((error: unknown) => {
    throw new Fixable(`WIQD doesn't accept this sign-in. ${messageOf(error)}`, 'Open the window and make a new one.');
  });
  const core = providers.find((p) => /Microsoft 365/i.test(p.provider));
  if (core?.status !== 'signed in' || !core.detail) {
    throw new Fixable("WIQD doesn't accept this sign-in.", 'Open the window and make a new one.');
  }
  return core.detail;
}

export async function installAz(): Promise<void> {
  const winget = windows ? onPath('winget.exe') : '';
  const brew = process.platform === 'darwin' ? onPath('brew') : '';
  if (!winget && !brew) {
    throw new Fixable('Install the Azure CLI yourself, then come back.', 'https://aka.ms/installazurecli');
  }
  const agree = ['--accept-source-agreements', '--accept-package-agreements'];
  const { code, out, err } = winget
    ? await run(
        { file: winget, args: ['install', '--exact', '--id', 'Microsoft.AzureCLI', '--silent', ...agree] },
        [],
        {
          timeoutMs: 900_000,
        },
      )
    : await run({ file: brew, args: ['install', 'azure-cli'] }, [], { timeoutMs: 900_000 });
  if (!findAz()) throw new Fixable(`The Azure CLI didn't install (${code}). ${(err || out).trim().slice(-300)}`);
}

export async function installWiqd(): Promise<void> {
  const { code, err } = await run(npm(), ['install', '--global', '@microsoft/wiqd@1.4'], { timeoutMs: 900_000 });
  if (code !== 0 || !(await findWiqd())) {
    throw new Fixable(
      `WIQD didn't install. ${err.trim().slice(-300)}`,
      'https://microsoft.github.io/wiqd/getting-started/installation/',
    );
  }
}

/** Shows a page. With `--no-browser` on the command line, setup never opens one. */
export function openBrowser(url: string): void {
  if (process.argv.includes('--no-browser')) return;
  const [file, args] = windows
    ? (['rundll32.exe', ['url.dll,FileProtocolHandler', url]] as const)
    : process.platform === 'darwin'
      ? (['open', [url]] as const)
      : (['xdg-open', [url]] as const);
  spawn(file, args, { stdio: 'ignore', detached: true })
    .on('error', () => undefined)
    .unref();
}

/** Opens a program in its own window, for the few that insist on talking to a person directly. */
export function openWindow(title: string, command: Command, args: string[]): void {
  const all = [command.file, ...command.args, ...args];
  const quoted = all.map((a) => `"${a.replace(/"/g, '')}"`).join(' ');
  if (windows) {
    // The window stays open when the program ends, because the person still has to copy something from it.
    spawn('cmd.exe', ['/d', '/c', `start "${title.replace(/"/g, '')}" cmd /d /k "${quoted}"`], {
      stdio: 'ignore',
      windowsVerbatimArguments: true,
    });
  } else if (process.platform === 'darwin') {
    const script = quoted.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    spawn('osascript', ['-e', `tell app "Terminal" to do script "${script}"`, '-e', 'tell app "Terminal" to activate']);
  } else {
    // Other systems have no standard terminal, so this uses the one that setup was started from.
    spawn(command.file, [...command.args, ...args], { stdio: 'inherit' });
  }
}
