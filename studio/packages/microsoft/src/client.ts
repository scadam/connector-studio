import { Fixable, pause, readJson } from './waiting.ts';

export const ARM = 'https://management.azure.com';
export const GRAPH = 'https://graph.microsoft.com';
/** Power Platform keeps connectors and connections in one place, and environments in another. One token does for both. */
export const POWER_APPS = 'https://api.powerapps.com';
export const POWER_ENVIRONMENTS = 'https://api.bap.microsoft.com';
/** The second slash belongs there. Without it, Entra gives an app of one's own a token that Power Platform refuses. */
export const POWER_SCOPE = 'https://service.powerapps.com//.default';
/** Runs Microsoft's network test from inside an environment. */
export const POWER_PLATFORM_SCOPE = 'https://api.powerplatform.com/.default';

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

export interface CallOptions {
  headers?: Record<string, string>;
  /** API version, for Azure Resource Manager. */
  api?: string;
}

interface Answer {
  error?: { code?: string; message?: string; details?: unknown[] };
}

/** Calls Microsoft's services as one person. Where the tokens for that come from is the only difference between uses. */
export abstract class Microsoft {
  abstract token(scope: string): Promise<string>;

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
      const token = await this.token(scope);
      let response: Response;
      try {
        response = await fetch(url, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
            ...headers,
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(90_000),
        });
      } catch (error) {
        if (error instanceof AzureError || error instanceof Fixable || attempt >= 4) throw error;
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
