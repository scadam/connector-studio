import { randomUUID } from 'node:crypto';
import { type Person, Workspace, type WorkspaceInput } from '@studio/core';
import { invalid, notFound, Problem } from './problem.ts';
import type { Store, Stored } from './store.ts';
import { person, type Workbench } from './workbench.ts';

type Item = Stored<'workspace'>;

/** What to put into a workspace. */
export interface Items {
  connections?: string[];
  plugins?: string[];
  /** Which of these were made for it. */
  made?: string[];
}

const both = (a: string[], b: string[] = []) => [...new Set([...a, ...b])];

/**
 * Selections of connections and plugins. They only decide what people see, never what somebody may do, and nothing in
 * them is a copy.
 */
export class Workspaces {
  private readonly store: Store;
  private readonly bench: Workbench;

  constructor(store: Store, bench: Workbench) {
    this.store = store;
    this.bench = bench;
  }

  async all(): Promise<Item[]> {
    return (await this.store.list('workspace')).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async get(id: string): Promise<Item> {
    const item = await this.store.get('workspace', id);
    if (!item) throw notFound('This workspace');
    return item;
  }

  /** Leaves out what doesn't exist, so that a workspace never counts something that is gone. */
  private async existing<T extends Items>(items: T): Promise<T> {
    const [connections, plugins] = await Promise.all([this.store.list('connection'), this.store.list('plugin')]);
    const known = new Set([...connections, ...plugins].map((x) => x.id));
    const only = (ids?: string[]) => ids?.filter((id) => known.has(id)) ?? [];
    return { ...items, connections: only(items.connections), plugins: only(items.plugins), made: only(items.made) };
  }

  private async assertNew(name: string, except = ''): Promise<void> {
    const same = (await this.all()).some((w) => w.id !== except && w.name.toLowerCase() === name.toLowerCase());
    if (same) throw invalid('There is a workspace with this name already.');
  }

  async create(user: Person, input: WorkspaceInput): Promise<Item> {
    await this.assertNew(input.name);
    const at = new Date().toISOString();
    const { connections, plugins } = await this.existing(input);
    const item = Workspace.parse({
      ...input,
      connections,
      plugins,
      id: randomUUID(),
      createdBy: person(user),
      createdAt: at,
      updatedAt: at,
    });
    const saved = await this.store.put('workspace', item);
    await this.bench.record(user, 'Created workspace', saved.name, saved.id);
    return saved;
  }

  async update(user: Person, id: string, input: WorkspaceInput, etag: string): Promise<Item> {
    await this.assertNew(input.name, id);
    const { connections, plugins } = await this.existing(input);
    const saved = await this.change(id, (w) => ({ ...w, ...input, connections, plugins, ...(etag ? { etag } : {}) }));
    await this.bench.record(user, 'Edited workspace', saved.name, id);
    return saved;
  }

  /** Puts something into a workspace. What is in there already stays as it is. */
  async add(id: string, items: Items): Promise<Item> {
    const { connections, plugins, made } = await this.existing(items);
    return this.change(id, (w) => ({
      ...w,
      connections: both(w.connections, connections),
      plugins: both(w.plugins, plugins),
      made: both(w.made, made),
    }));
  }

  /** Something that a person just made while they looked at a workspace belongs to it. */
  async adopt(id: string, items: Pick<Items, 'connections' | 'plugins'>): Promise<void> {
    if (!id) return;
    const made = [...(items.connections ?? []), ...(items.plugins ?? [])];
    // Somebody may have deleted the workspace in the meantime. What was made is still good.
    await this.add(id, { ...items, made }).catch(() => undefined);
  }

  /** Takes away the selection. What was made for it now belongs to another workspace that uses it, if there is one. */
  async remove(user: Person, id: string): Promise<void> {
    const item = await this.get(id);
    for (const other of (await this.all()).filter((w) => w.id !== id)) {
      const heir = item.made.filter((x) => other.connections.includes(x) || other.plugins.includes(x));
      if (heir.length) await this.change(other.id, (w) => ({ ...w, made: both(w.made, heir) }));
    }
    await this.store.remove('workspace', id);
    await this.bench.record(user, 'Deleted workspace', item.name, id);
  }

  /** Something is gone for good, so no workspace shows it any more. */
  async forget(id: string): Promise<void> {
    const without = (ids: string[]) => ids.filter((x) => x !== id);
    for (const w of await this.all()) {
      if (![...w.connections, ...w.plugins, ...w.made].includes(id)) continue;
      await this.change(w.id, (now) => ({
        ...now,
        connections: without(now.connections),
        plugins: without(now.plugins),
        made: without(now.made),
      }));
    }
  }

  /** Several things can be put into the same workspace at once, so a change that came too late is made again. */
  private async change(id: string, edit: (w: Item) => Item): Promise<Item> {
    for (let attempt = 1; ; attempt++) {
      const now = await this.get(id);
      const next = edit(now);
      try {
        return await this.store.put('workspace', { ...next, updatedAt: new Date().toISOString() });
      } catch (error) {
        const again = error instanceof Problem && error.status === 409 && next.etag === now.etag;
        if (!again || attempt === 10) throw error;
        await new Promise((r) => setTimeout(r, Math.random() * 40 * attempt));
      }
    }
  }
}
