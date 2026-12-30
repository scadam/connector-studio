import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pause, readJson, type Result, run, type RunOptions, SetupError } from './shell.ts';
import { findAz } from './tools.ts';

export const ARM = 'https://management.azure.com';
export const GRAPH = 'https://graph.microsoft.com';
/** Power Platform keeps connectors and connections in one place, and environments in another. One token does for both. */
export const POWER_APPS = 'https://api.powerapps.com';
export const POWER_ENVIRONMENTS = 'https://api.bap.microsoft.com';
const POWER_SCOPE = 'https://service.powerapps.com/.default';

/** An answer from Azure or Microsoft Graph that wasn't a success. */
export class AzureError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'AzureError';
    this.status = status;
    this.code = code;
  }
}

export interface Account {
  upn: string;
  tenantId: string;
  tenant: string;
}

export interface Subscription {
  id: string;
  name: string;
}

export interface CallOptions {
  headers?: Record<string, string>;
  /** API version, for Azure Resource Manager. */
  api?: string;
}

interface Answer {
  error?: { code?: string; message?: string; details?: unknown[] };
}

export class Azure {
  tenantId = '';
  private readonly env: Record<string, string>;
  private readonly tokens = new Map<string, { value: string; until: number }>();

  constructor(home: string) {
    // Setup keeps its own Azure CLI sign-in, so a person's usual one is never switched to the demo tenant.
    const folder = process.env.AZURE_CONFIG_DIR ?? join(home, 'azure');
    if (!process.env.AZURE_CONFIG_DIR) {
      mkdirSync(folder, { recursive: true });
      const config = join(folder, 'config');
      // Signing in through the browser keeps the demo account out of the Windows account list.
      const settings = '[core]\nenable_broker_on_windows = false\nlogin_experience_v2 = off\n';
      if (!existsSync(config)) writeFileSync(config, settings);
    }
    this.env = { AZURE_CONFIG_DIR: folder };
  }

  async cli<T>(args: string[], options: RunOptions = {}): Promise<T> {
    const { out } = await this.run([...args, '--only-show-errors', '--output', 'json'], options);
    return readJson<T>(out) as T;
  }

  /** Runs the Azure CLI and returns everything it printed, notices included. */
  async run(args: string[], options: RunOptions = {}): Promise<Result> {
    const az = findAz();
    if (!az) throw new SetupError('Install the Azure CLI first.');
    const result = await run(az, args, { ...options, env: this.env });
    if (result.code !== 0) {
      const text = result.err
        .split(/\r?\n/)
        .filter((line) => line.trim() && !line.startsWith('WARNING:'))
        .map((line) => line.replace(/^ERROR: /, ''));
      throw new AzureError(0, 'cli', text.slice(0, 6).join(' ') || 'The Azure CLI stopped.');
    }
    return result;
  }

  /** Who is signed in, or null. A sign-in that has expired counts as signed out. */
  async account(): Promise<Account | null> {
    type Shown = { tenantId: string; tenantDefaultDomain?: string; user?: { name?: string } };
    try {
      const shown = await this.cli<Shown>(['account', 'show']);
      this.tenantId = shown.tenantId;
      await this.token(`${ARM}/.default`);
      return {
        upn: shown.user?.name ?? '',
        tenantId: shown.tenantId,
        tenant: shown.tenantDefaultDomain || shown.tenantId,
      };
    } catch {
      return null;
    }
  }

  async signIn(tenant: string): Promise<void> {
    if (tenant && !/^[A-Za-z0-9.-]{3,253}$/.test(tenant)) {
      throw new SetupError("That isn't a tenant. Enter its domain, such as contoso.onmicrosoft.com.");
    }
    this.tokens.clear();
    const where = tenant ? ['--tenant', tenant] : [];
    await this.cli(['login', '--allow-no-subscriptions', ...where], { timeoutMs: 600_000 });
  }

  async signOut(): Promise<void> {
    this.tokens.clear();
    this.tenantId = '';
    await this.cli(['logout']).catch(() => undefined);
  }

  /** A token for the signed-in person. `fresh` skips the copy that setup keeps. */
  async token(scope: string, fresh = false): Promise<string> {
    const known = this.tokens.get(scope);
    if (known && !fresh && known.until > Date.now()) return known.value;
    const args = ['account', 'get-access-token', '--scope', scope];
    type Token = { accessToken: string; expires_on?: number };
    const token = await this.cli<Token>([...args, ...(this.tenantId ? ['--tenant', this.tenantId] : [])]);
    const until = (token.expires_on ?? Date.now() / 1000 + 900) * 1000 - 5 * 60_000;
    this.tokens.set(scope, { value: token.accessToken, until });
    return token.accessToken;
  }

  /** Calls Azure Resource Manager. */
  arm<T>(method: string, path: string, body?: unknown, options: CallOptions = {}): Promise<T> {
    const join = path.includes('?') ? '&' : '?';
    const url = path.startsWith(ARM) ? path : `${ARM}${path}${options.api ? `${join}api-version=${options.api}` : ''}`;
    return this.request<T>(ARM, method, url, body, options.headers);
  }

  /** Calls Microsoft Graph. */
  graph<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    return this.request<T>(GRAPH, method, path.startsWith(GRAPH) ? path : `${GRAPH}${path}`, body, headers);
  }

  /** Calls Power Platform. */
  power<T>(base: typeof POWER_APPS | typeof POWER_ENVIRONMENTS, method: string, path: string, body?: unknown) {
    return this.request<T>(base, method, `${base}/providers${path}`, body, {}, POWER_SCOPE);
  }

  /** Calls the database of one environment. */
  dataverse<T>(address: string, method: string, path: string, body?: unknown): Promise<T> {
    const base = address.replace(/\/$/, '');
    const url = `${base}/api/data/v9.2/${path}`;
    return this.request<T>(base, method, url, body, { accept: 'application/json', prefer: 'return=representation' });
  }

  async all<T>(path: string, api: string): Promise<T[]> {
    const items: T[] = [];
    let next = `${ARM}${path}${path.includes('?') ? '&' : '?'}api-version=${api}`;
    while (next) {
      const page = await this.arm<{ value?: T[]; nextLink?: string }>('GET', next);
      items.push(...(page.value ?? []));
      next = page.nextLink ?? '';
    }
    return items;
  }

  /** Reads something that may not exist. */
  async find<T>(work: Promise<T>): Promise<T | null> {
    try {
      return await work;
    } catch (error) {
      if (error instanceof AzureError && error.status === 404) return null;
      throw error;
    }
  }

  private async request<T>(
    base: string,
    method: string,
    url: string,
    body: unknown,
    headers: Record<string, string> = {},
    scope = `${base}/.default`,
  ): Promise<T> {
    // The token goes only to the service that it was made for.
    if (!url.startsWith(`${base}/`)) throw new AzureError(0, 'address', 'Azure sent an unexpected address.');
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await fetch(url, {
          method,
          headers: {
            authorization: `Bearer ${await this.token(scope)}`,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
            ...headers,
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(90_000),
        });
      } catch (error) {
        if (error instanceof AzureError || error instanceof SetupError || attempt >= 4) throw error;
        await pause(3000);
        continue;
      }
      if ((response.status === 429 || response.status >= 502) && attempt < 6) {
        await pause(Math.min(Number(response.headers.get('retry-after')) || 2 ** attempt, 30) * 1000);
        continue;
      }
      const text = await response.text();
      const answer = (text ? readJson<T & Answer>(text) : null) ?? ({} as T & Answer);
      if (response.ok) return answer;
      const { code = `HTTP ${response.status}`, message } = answer.error ?? {};
      throw new AzureError(response.status, code, explain(answer.error) || message || text.slice(0, 300));
    }
  }
}

/** Azure nests the real reason several levels deep. This finds it. */
export function explain(error: unknown): string {
  const reasons = new Set<string>();
  const visit = (node: unknown, depth: number) => {
    if (!node || typeof node !== 'object' || depth > 8) return;
    const { message, details } = node as { message?: unknown; details?: unknown };
    const inner = Array.isArray(details) ? details : [];
    if (typeof message === 'string') {
      const wrapped = readJson<Answer>(message);
      if (wrapped?.error) return visit(wrapped.error, depth + 1);
      if (!inner.length) reasons.add(message.trim());
    }
    for (const item of inner) visit(item, depth + 1);
  };
  visit(error, 0);
  return [...reasons].join(' ').slice(0, 1200);
}
