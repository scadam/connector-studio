import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ARM, AzureError, Fixable, Microsoft, readJson } from '../../../packages/microsoft/src/index.ts';
import { type Result, run, type RunOptions } from './shell.ts';
import { findAz } from './tools.ts';

export interface Account {
  upn: string;
  tenantId: string;
  tenant: string;
}

/** Microsoft's services as the person who signed in to setup, through the Azure CLI. */
export class Azure extends Microsoft {
  tenantId = '';
  private readonly env: Record<string, string>;
  private readonly tokens = new Map<string, { value: string; until: number }>();

  constructor(home: string) {
    super();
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
    if (!az) throw new Fixable('Install the Azure CLI first.');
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
      throw new Fixable("That isn't a tenant. Enter its domain, such as contoso.onmicrosoft.com.");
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
}
