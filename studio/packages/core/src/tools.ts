import type { Access, Connection, ConnectionInput, Scan, System, Tool } from './model.ts';
import { isExact, isInAgent365, isPublished, type Way } from './paths.ts';
import { inWords } from './words.ts';

export interface RawTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean };
  _meta?: Record<string, unknown>;
}

/** Stable JSON: object keys sorted at every level, so equal content always gives an equal hash. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

const DESTRUCTIVE = /(^|[_\-./])(delete|remove|cancel|purge|terminate|revoke|destroy|drop|wipe|reset)/;
const READ = /(^|[_\-./])(get|list|search|find|read|lookup|query|fetch|describe|show|view|count|check|browse|retrieve)/;

/** Splits camelCase so that "deleteUser" and "delete_user" are read the same way. */
const words = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

export function classify(tool: RawTool): { access: Access; accessFrom: Tool['accessFrom'] } {
  const { readOnlyHint, destructiveHint } = tool.annotations ?? {};
  if (readOnlyHint === true) return { access: 'read', accessFrom: 'server' };
  if (destructiveHint === true) return { access: 'destructive', accessFrom: 'server' };
  if (readOnlyHint === false || destructiveHint === false) return { access: 'write', accessFrom: 'server' };
  const name = words(tool.name);
  if (DESTRUCTIVE.test(name)) return { access: 'destructive', accessFrom: 'studio' };
  return { access: READ.test(name) ? 'read' : 'write', accessFrom: 'studio' };
}

const RANK: Record<Access, number> = { read: 0, write: 1, destructive: 2 };

/** What a tool's own server says that it does. Empty when it says nothing. */
export const statedAccess = (t: Pick<Tool, 'access' | 'accessFrom' | 'stated'>): Access | '' =>
  t.stated || (t.accessFrom === 'server' ? t.access : '');

/** Whether a person may say this about a tool. Nobody may call one more harmless than its own server does. */
export function maySay(t: Pick<Tool, 'access' | 'accessFrom' | 'stated'>, access: Access): boolean {
  const stated = statedAccess(t);
  return !stated || RANK[access] >= RANK[stated];
}

/** Tools that a person calls more harmless than their names sound. Their servers say nothing, so an approver has to know. */
export const softened = (tools: Tool[]): { tool: Tool; sounds: Access }[] =>
  tools.flatMap((tool) => {
    const sounds = classify({ name: tool.name }).access;
    return tool.accessFrom === 'person' && RANK[tool.access] < RANK[sounds] ? [{ tool, sounds }] : [];
  });

/** The first example in the hint for an input: "DE" in "Two-letter country code. Example: DE". */
export function exampleIn(hint = ''): string {
  const text = /\bExamples?: (.+)$/.exec(hint)?.[1] ?? '';
  // JSON can hold everything that ends an example elsewhere.
  if (/^[[{]/.test(text)) return /^.+?[}\]](?=\. |$)/.exec(text)?.[0] ?? '';
  const first = /^.+?(?= or | for |\. |$)/.exec(text)?.[0] ?? '';
  // Single words with commas between them are several examples.
  return /^[\w.-]+(, [\w.-]+)+$/.test(first) ? first.split(', ')[0]! : first;
}

export const needsView = (tool: Pick<Tool, 'view'>) => tool.view === 'opens' || tool.view === 'inside';

/** Azure gateways and Microsoft's own pass on text only, so views can't open behind one. */
export const passesViews = (c: Pick<ConnectionInput, 'path' | 'gateway' | 'system'>) =>
  !isPublished(c) && !isInAgent365(c);

/** Tools that nobody approved, and that Copilot can reach all the same, because the Studio doesn't decide about the list. */
export const unguarded = (c: Way & { system: System; tools: Tool[] }): Tool[] =>
  isExact(c) ? [] : c.tools.filter((t) => !t.enabled || t.held);

/** Tools that need a view start switched off where it could not open. */
export const suitTools = (tools: Tool[], c: Pick<ConnectionInput, 'path' | 'gateway' | 'system'>): Tool[] =>
  tools.map((t) => (needsView(t) ? { ...t, enabled: passesViews(c) && t.access === 'read' } : t));

/** What people call a tool. A gateway passes on no titles, so the name has to do for what was read through one. */
export const toolTitle = ({ title, name }: Pick<Tool, 'title' | 'name'>): string => title || inWords(name);

export const publishedName = (namespace: string, tool: string) => `${namespace}_${tool}`;

export function stripNamespace(namespace: string, tools: RawTool[]): RawTool[] {
  const prefix = `${namespace}_`;
  return tools.filter((t) => t.name.startsWith(prefix)).map((t) => ({ ...t, name: t.name.slice(prefix.length) }));
}

export type ToolDiff = Pick<Scan, 'added' | 'removed' | 'changed'>;

export function diffTools(known: Tool[], current: Tool[]): ToolDiff {
  const old = new Map(known.map((t) => [t.name, t]));
  const after = new Map(current.map((t) => [t.name, t]));
  const changed: ToolDiff['changed'] = [];
  for (const [name, now] of after) {
    const was = old.get(name);
    if (!was) continue;
    const fields: string[] = [];
    if (was.description !== now.description) fields.push('description');
    if (canonicalJson(was.inputSchema) !== canonicalJson(now.inputSchema)) fields.push('inputs');
    const [before, since] = [statedAccess(was), statedAccess(now)];
    if (before && since && before !== since) fields.push('effect');
    if (!fields.length && was.fingerprint !== now.fingerprint) fields.push('definition');
    if (fields.length) changed.push({ name, fields });
  }
  return {
    added: [...after.keys()].filter((n) => !old.has(n)),
    removed: [...old.keys()].filter((n) => !after.has(n)),
    changed,
  };
}

export const hasChanges = (diff: ToolDiff) => diff.added.length + diff.removed.length + diff.changed.length > 0;

/** Whether a supplier can change the tools at all. Those of an API that came from an uploaded file stay as they are. */
export const canChange = ({ system }: { system: Pick<System, 'kind' | 'specUrl'> }) =>
  system.kind === 'mcp' || system.specUrl !== '';

/**
 * Applies a new scan without widening access: new tools arrive switched off, and a changed tool that was switched on
 * keeps its approved definition and is held until someone reviews the new one.
 */
export function mergeScan(known: Tool[], current: Tool[]): { tools: Tool[]; pending: Tool[]; diff: ToolDiff } {
  const diff = diffTools(known, current);
  const before = new Map(known.map((t) => [t.name, t]));
  const changed = new Set(diff.changed.map((c) => c.name));
  const pending: Tool[] = [];
  const tools = current.map((now): Tool => {
    const was = before.get(now.name);
    if (!was) return { ...now, enabled: false, mark: 'new' };
    const next: Tool = { ...now, ...remembered(was, now), enabled: was.enabled, held: false, mark: was.mark };
    if (changed.has(now.name) && was.enabled) {
      pending.push(next);
      return { ...was, held: true };
    }
    return next;
  });
  return { tools, pending, diff };
}

/**
 * What fills the gaps in a new reading. One made through the gateway carries no titles, markers or views, and a guess
 * from a tool's name never replaces what its server said or a person decided. A person's word only counts as long as it
 * is stricter than the server's.
 */
function remembered(was: Tool, now: Tool): Partial<Tool> {
  const stated = statedAccess(now) || statedAccess(was);
  const own = was.accessFrom === 'person' && maySay({ ...was, stated }, was.access);
  return {
    title: now.title || was.title,
    view: needsView(now) ? now.view : (was.view ?? 'none'),
    operation: now.operation ?? was.operation,
    stated,
    ...(stated && !own ? { access: stated, accessFrom: 'server' } : { access: was.access, accessFrom: was.accessFrom }),
  };
}

/** What a reviewer accepts: the new definitions replace the held ones. */
export function acceptPending(tools: Tool[], pending: Tool[]): Tool[] {
  const next = new Map(pending.map((t) => [t.name, t]));
  return tools.map((t) => (t.held ? (next.get(t.name) ?? t) : t));
}

/** What a reviewer refuses: tools stay known, in their newest form, but switched off. */
export const refuseTools = (tools: Tool[], pending: Tool[], names: ReadonlySet<string>): Tool[] =>
  tools.map((t) =>
    names.has(t.name)
      ? { ...(pending.find((p) => p.name === t.name) ?? t), enabled: false, held: false, mark: 'refused' }
      : t,
  );

// ---- Decisions about tools -------------------------------------------------------------------------------------------

type Sited = Pick<Connection, 'id' | 'state' | 'tools' | 'pending'>;

/** Tools that the supplier added after the approval, and that nobody has decided about yet. */
export const newTools = ({ tools }: Pick<Connection, 'tools'>): Tool[] => tools.filter((t) => t.mark === 'new');

/** How many decisions about tools are waiting: one for each that changed, and one for all new ones together. */
export const openDecisions = (c: Pick<Connection, 'tools' | 'pending'>): number =>
  c.pending.length + (newTools(c).length ? 1 : 0);

/** Every wording of a tool that a connection knows: the approved one and, after a change, the new one. */
const wordings = ({ tools, pending }: Sited, name: string) =>
  [...tools, ...pending].filter((t) => t.name === name).map((t) => t.fingerprint);

/** The other connections on which the same tool is in use. The same means: the same name, and worded the same. */
export function alsoOn<C extends Sited>(c: Sited, name: string, all: readonly C[]): C[] {
  const known = new Set(wordings(c, name));
  return all.filter(
    (o) =>
      o.id !== c.id &&
      ['approved', 'live', 'paused'].includes(o.state) &&
      o.tools.some((t) => t.name === name && t.enabled) &&
      wordings(o, name).some((w) => known.has(w)),
  );
}

/** Tools of which somebody refused the very same ones on another connection. */
export const refusedElsewhere = <C extends Sited>(
  c: { id?: string; tools: Tool[] },
  all: readonly C[],
): { tool: Tool; on: C }[] =>
  c.tools.flatMap((tool) => {
    const same = (t: Tool) => t.mark === 'refused' && t.name === tool.name && t.fingerprint === tool.fingerprint;
    const on = all.find((o) => o.id !== c.id && o.tools.some(same));
    return on ? [{ tool, on }] : [];
  });

/** Tools as a new connection starts with them: what somebody refused elsewhere is off, until its maker decides otherwise. */
export function offWhereRefused<C extends Sited>(tools: Tool[], all: readonly C[]): Tool[] {
  const refused = new Set(refusedElsewhere({ tools }, all).map(({ tool }) => tool.name));
  return tools.map((t) => (refused.has(t.name) ? { ...t, enabled: false } : t));
}

export const callable = (tools: Tool[]) => tools.filter((t) => t.enabled && !t.held);
export const changesData = (tools: Tool[]) => callable(tools).some((t) => t.access !== 'read');
