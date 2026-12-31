import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where the Studio's code is. */
export const STUDIO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const REPOSITORY = dirname(STUDIO);
/** What people open to get this window. */
export const START = join(REPOSITORY, process.platform === 'win32' ? 'Start-Studio.cmd' : 'start-studio.sh');

/** What setup remembers is kept outside the repository, so it can't be committed by accident. */
export const HOME = process.env.STUDIO_SETUP_HOME ?? join(userFolder(), 'ConnectorStudio');

function userFolder(): string {
  if (process.platform === 'win32') return process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local');
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support');
  return process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share');
}

export interface Choice {
  /** Domain or ID of the tenant to sign in to. */
  tenant: string;
  subscriptionId: string;
  region: string;
  resourceGroup: string;
  /** A second copy of every demo system that has no public address. */
  privateSystem: boolean;
  /** Joins this network to Cowork's own environment, so nothing is on the internet. It uses the same private systems. */
  extended: boolean;
  /** A small API Management instance besides the AI Gateway. Agent 365 doesn't know it. */
  apiManagement: boolean;
  /** Kong and LiteLLM, two gateways of other vendors, in front of the demo systems. */
  vendors: boolean;
  /** Lets WIQD create connections at Microsoft, and the Studio build and register servers in Agent 365. */
  managed: boolean;
  /** Fills the Studio with the standard demo. People can also create it there later. */
  standard: boolean;
}

export const DEFAULT_CHOICE: Choice = {
  tenant: '',
  subscriptionId: '',
  region: 'eastus2',
  resourceGroup: 'rg-connector-studio',
  privateSystem: true,
  extended: false,
  apiManagement: true,
  vendors: true,
  managed: true,
  standard: true,
};

export function load<T extends object>(name: string, fallback: T): T {
  try {
    return { ...fallback, ...(JSON.parse(readFileSync(join(HOME, name), 'utf8')) as Partial<T>) };
  } catch {
    return fallback;
  }
}

export function save(name: string, value: unknown): void {
  mkdirSync(HOME, { recursive: true });
  writeFileSync(join(HOME, name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

/** The same subscription and resource group always give the same names, so running setup again changes nothing. */
export function suffixFor(subscriptionId: string, resourceGroup: string): string {
  const hash = createHash('sha256').update(`${subscriptionId}/${resourceGroup}`.toLowerCase()).digest('hex');
  return BigInt(`0x${hash.slice(0, 16)}`)
    .toString(36)
    .padStart(6, '0')
    .slice(0, 6);
}

/** The same input always gives the same GUID, so repeating a step never creates a second one. */
export function stableGuid(value: string): string {
  const h = createHash('sha256').update(value).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
