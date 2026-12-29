import { type Container, CosmosClient, ErrorResponse } from '@azure/cosmos';
import { ManagedIdentityCredential } from '@azure/identity';
import {
  type AuditEntry,
  type Connection,
  type Job,
  type Plugin,
  type Rules,
  upgrade,
  type Workspace,
} from '@studio/core';
import type { Config } from './config.ts';
import { conflict } from './problem.ts';

/** A PC on which somebody had the Start-Studio window open. It does WIQD's work. */
export interface Helper {
  id: string;
  /** Who that was. */
  person?: string;
  name: string;
  machine: string;
  wiqd: string;
  /** The file that opens the window. It can hold somebody's user name, so only that person sees it. */
  start?: string;
  seenAt: string;
}

export interface CatalogEntry {
  id: string;
  title: string;
  description: string;
  publisher: string;
  type: string;
  status: string;
}

export interface Kinds {
  connection: Connection;
  plugin: Plugin;
  workspace: Workspace;
  job: Job;
  entry: AuditEntry;
  spec: { id: string; content: string };
  /** The last ZIP that WIQD built for a plugin. */
  package: { id: string; base64: string };
  rules: Rules & { id: string };
  helper: Helper;
  catalog: { id: string; at: string; source: string; error: string; entries: CatalogEntry[] };
}
export type Kind = keyof Kinds;
export type Stored<K extends Kind> = Kinds[K] & { etag?: string };

export interface ListOptions {
  /** Keeps only activity about one connection or plugin. */
  about?: string;
  newestBy?: string;
  limit?: number;
}

/** One small store for everything the Studio keeps. Writes with an etag fail if someone else changed the item first. */
export interface Store {
  list<K extends Kind>(kind: K, options?: ListOptions): Promise<Stored<K>[]>;
  get<K extends Kind>(kind: K, id: string): Promise<Stored<K> | null>;
  put<K extends Kind>(kind: K, item: Stored<K>): Promise<Stored<K>>;
  remove(kind: Kind, id: string): Promise<void>;
}

const CHANGED = 'Someone else changed this while you were working. Reload to see the latest version.';

export class MemoryStore implements Store {
  private readonly items = new Map<string, unknown>();
  private version = 0;

  async list<K extends Kind>(kind: K, { about, newestBy, limit }: ListOptions = {}) {
    const all = [...this.items.entries()]
      .filter(([key, value]) => key.startsWith(`${kind}/`) && (!about || (value as AuditEntry).targetId === about))
      .map(([, value]) => structuredClone(value) as Stored<K>);
    if (newestBy) {
      const at = (item: Stored<K>) => String((item as Record<string, unknown>)[newestBy] ?? '');
      all.sort((a, b) => at(b).localeCompare(at(a)));
    }
    return limit ? all.slice(0, limit) : all;
  }

  async get<K extends Kind>(kind: K, id: string) {
    const item = this.items.get(`${kind}/${id}`);
    return item ? (structuredClone(item) as Stored<K>) : null;
  }

  async put<K extends Kind>(kind: K, item: Stored<K>) {
    const key = `${kind}/${item.id}`;
    const current = this.items.get(key) as Stored<K> | undefined;
    if (item.etag && current?.etag !== item.etag) throw conflict(CHANGED);
    const saved = { ...structuredClone(item), etag: String(++this.version) };
    this.items.set(key, saved);
    return structuredClone(saved);
  }

  async remove(kind: Kind, id: string) {
    this.items.delete(`${kind}/${id}`);
  }
}

const SYSTEM_FIELDS = ['_rid', '_self', '_attachments', '_ts', '_etag', 'kind', 'ownKind'];

/** The database groups items by `kind`. A job has a kind of its own, so that one is kept under another name. */
export function toDocument(kind: Kind, item: object): Record<string, unknown> & { kind: Kind } {
  const { etag: _, kind: ownKind, ...data } = item as Record<string, unknown>;
  return { ...data, ...(ownKind === undefined ? {} : { ownKind }), kind };
}

export function fromDocument<K extends Kind>(document: Record<string, unknown>): Stored<K> {
  const { _etag: etag, ownKind } = document;
  const fields = Object.fromEntries(Object.entries(document).filter(([key]) => !SYSTEM_FIELDS.includes(key)));
  const item = document.kind === 'connection' ? upgrade(fields) : fields;
  return { ...item, ...(ownKind === undefined ? {} : { kind: ownKind }), etag } as unknown as Stored<K>;
}

export class CosmosStore implements Store {
  private readonly container: Container;

  constructor(config: Config) {
    const client = new CosmosClient({
      endpoint: config.cosmosEndpoint,
      aadCredentials: new ManagedIdentityCredential({ clientId: config.identityClientId }),
      userAgentSuffix: 'connector-studio',
    });
    this.container = client.database(config.cosmosDatabase).container('items');
  }

  async list<K extends Kind>(kind: K, { about, newestBy, limit }: ListOptions = {}) {
    // The field and the number come from this code. What comes from a request is passed as a parameter.
    const top = limit ? `TOP ${limit} ` : '';
    const only = about ? ' WHERE c.targetId = @about' : '';
    const order = newestBy ? ` ORDER BY c.${newestBy} DESC` : '';
    const { resources } = await this.container.items
      .query<Record<string, unknown>>(
        {
          query: `SELECT ${top}* FROM c${only}${order}`,
          parameters: about ? [{ name: '@about', value: about }] : [],
        },
        { partitionKey: kind },
      )
      .fetchAll();
    return resources.map((r) => fromDocument<K>(r));
  }

  async get<K extends Kind>(kind: K, id: string) {
    const { resource } = await this.container.item(id, kind).read<Record<string, unknown>>();
    return resource ? fromDocument<K>(resource) : null;
  }

  async put<K extends Kind>(kind: K, item: Stored<K>) {
    try {
      const { resource } = await this.container.items.upsert<Record<string, unknown>>(
        toDocument(kind, item),
        item.etag ? { accessCondition: { type: 'IfMatch', condition: item.etag } } : {},
      );
      return fromDocument<K>(resource as Record<string, unknown>);
    } catch (error) {
      if (error instanceof ErrorResponse && error.code === 412) throw conflict(CHANGED);
      throw error;
    }
  }

  async remove(kind: Kind, id: string) {
    try {
      await this.container.item(id, kind).delete();
    } catch (error) {
      if (!(error instanceof ErrorResponse && error.code === 404)) throw error;
    }
  }
}
