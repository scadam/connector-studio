import { ManagedIdentityCredential } from '@azure/identity';
import type { Config } from '../config.ts';
import { Problem } from '../problem.ts';

/** Keeps the one secret that the Studio has: WIQD's sign-in. */
export interface Vault {
  /** An empty string when there is none. */
  read(): Promise<string>;
  write(value: string, until: string): Promise<void>;
}

const NAME = 'wiqd-sign-in';
const API = 'api-version=7.4';

/** Azure Key Vault, reached through the network and with the Studio's own identity. Nobody else has a role there. */
export class KeyVault implements Vault {
  private readonly at: string;
  private readonly identity: ManagedIdentityCredential;

  constructor(config: Config) {
    this.at = `${config.vaultUrl}/secrets/${NAME}?${API}`;
    this.identity = new ManagedIdentityCredential({ clientId: config.identityClientId });
  }

  async read(): Promise<string> {
    const response = await this.request('GET');
    if (response.status === 404) return '';
    if (!response.ok) throw broken(response.status);
    return ((await response.json()) as { value?: string }).value ?? '';
  }

  async write(value: string, until: string): Promise<void> {
    const exp = Math.floor(Date.parse(until) / 1000);
    const response = await this.request('PUT', { value, contentType: 'WIQD', attributes: { enabled: true, exp } });
    if (!response.ok) throw broken(response.status);
  }

  private async request(method: string, body?: object): Promise<Response> {
    const { token } = await this.identity.getToken('https://vault.azure.net/.default');
    return fetch(this.at, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15_000),
    });
  }
}

const broken = (status: number) => new Problem(502, 'vault', `The Studio's key vault answered HTTP ${status}.`);

export class MemoryVault implements Vault {
  private value = '';
  async read() {
    return this.value;
  }
  async write(value: string) {
    this.value = value;
  }
}
