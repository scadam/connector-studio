import { type DemoSummary, demoTool } from './demos.ts';
import { exampleAt, exampleOf } from './examples.ts';
import { endpointOf } from './flow.ts';
import type { Ask, Connection, Plugin, Workspace } from './model.ts';
import { isManaged, isPublished } from './paths.ts';
import { connectorKeys } from './plugin.ts';
import { RECIPES } from './recipes.ts';
import type { CopilotRun } from './run.ts';
import { calledName } from './skill.ts';
import { callable } from './tools.ts';

/*
 * What to ask a plugin in a demo, and what it takes so that Copilot really uses it. Measured on December 29, 2026, with
 * 144 questions about eight plugins:
 * - People connect to a system once for each plugin. Copilot leaves out a plugin that waits for this. It takes another
 *   one, or answers by itself, and rarely says why.
 * - With the connection in place, naming the skill and the plugin worked best.
 */

/** A question that a plugin can answer, and what helps Copilot to find it. */
export interface PluginQuestion {
  text: string;
  /** The skill that is made for it. */
  skill: string;
  /** The tool that has the answer, as Copilot calls it, and its connection. Empty for more than one system. */
  tool: string;
  system: string;
  /** Whether it changes a record. Copilot asks first. */
  changes: boolean;
}

/** The plugins of the ready-made demos, by their names. */
const READY_MADE = new Map(RECIPES.flatMap((r) => r.plugins.map((p) => [p.name, p])));

/** A plugin for several systems would drown in the questions of each one. */
const FEW = 3;

interface Around {
  connections: Connection[];
  workspaces: Workspace[];
  demos: DemoSummary[];
}

type Asking = Pick<Plugin, 'id' | 'name' | 'skills' | 'connections'>;

/** The connections of a plugin, in its own order. */
export const connectionsOf = ({ connections }: Pick<Plugin, 'connections'>, all: Connection[]): Connection[] =>
  connections.flatMap((id) => all.find((c) => c.id === id) ?? []);

/** What people can ask a plugin: its story first, then what each of its systems is good for. */
export function questionsOf(plugin: Asking, { connections, workspaces, demos }: Around): PluginQuestion[] {
  const own = connectionsOf(plugin, connections);
  const known = READY_MADE.get(plugin.name);
  const has = (skill: string) => plugin.skills.some((s) => s.name === skill);
  const first = plugin.skills[0]?.name ?? '';
  const systems = own.map((c) => {
    const demo = demos.find((d) => d.id === c.demo);
    const example = demo ? undefined : exampleOf(exampleAt(c.system.url));
    return { c, demo, example, name: demo?.product ?? example?.name ?? c.displayName };
  });
  // Copilot often keeps an answer from Microsoft Learn to itself, so nothing should begin with one.
  systems.sort((a, b) => Number(a.example?.id === 'learn') - Number(b.example?.id === 'learn'));
  const names = new Set(systems.flatMap(({ c, name }) => [name, c.displayName]));

  const whole = (text: string): PluginQuestion => ({ text, skill: first, tool: '', system: '', changes: false });
  const story = known?.asks
    ? known.asks.map(whole)
    : workspaces
        .filter((w) => w.plugins.includes(plugin.id))
        .flatMap((w) => w.asks)
        .filter((a) => (a.uses.length ? a.uses.every((u) => names.has(u)) : !known))
        .map((a) => whole(a.text));

  const told = new Set(story.map((q) => q.text));
  const each = systems.flatMap(({ c, demo, example }) => {
    const skill = known?.handles?.[example?.id ?? ''] ?? demo?.skill ?? '';
    // A ready-made plugin answers only what its own instructions are about.
    if (known && !known.own && !has(skill)) return [];
    const tools = new Map(callable(c.tools).map((t) => [t.name, t]));
    const asks = (demo?.asks ?? (example ? [example.proof, ...example.more] : []))
      .map((a) => ({ text: a.text, tool: demo ? demoTool(c, a.tool) : a.tool }))
      .filter((a) => tools.has(a.tool));
    const more = asks.filter((a) => !told.has(a.text));
    const some = systems.length > 1 && !known?.handles ? more.slice(0, FEW) : more;
    return asks
      .filter((a) => told.has(a.text) || some.includes(a))
      .map(({ text, tool }): PluginQuestion => ({
        text,
        skill: has(skill) ? skill : first,
        tool: calledName(c, tool),
        system: c.displayName,
        changes: tools.get(tool)!.access !== 'read',
      }));
  });
  // The same question can come from both. The one that knows its tool says more.
  const best = new Map<string, PluginQuestion>();
  for (const q of [...story, ...each]) if (!best.get(q.text)?.tool) best.set(q.text, q);
  return [...best.values()];
}

/** The plugin that a question of a story is for: the one that it belongs to, or the smallest that has every system. */
export function answererOf<P extends Asking>(ask: Ask, plugins: P[], around: Around): P | undefined {
  const small = [...plugins].sort((a, b) => a.connections.length - b.connections.length);
  const own = small.find((p) => READY_MADE.get(p.name)?.asks?.includes(ask.text));
  return own ?? small.find((p) => questionsOf(p, around).some((q) => q.text === ask.text));
}

/** The question as Copilot gets it. With the skill and the plugin in it, Copilot doesn't have to guess. */
export function askAs(question: string, plugin: string, skill = ''): string {
  if (!plugin) return question;
  return skill
    ? `Use the ${skill} skill of the ${plugin} plugin. ${question}`
    : `Use the ${plugin} plugin. ${question}`;
}

/** The same once more, for when Copilot took another way: this time with the tool that has the answer. */
export function askAgainAs(question: string, plugin: string, q: Pick<PluginQuestion, 'skill' | 'tool' | 'system'>) {
  const with_ = q.tool ? `the tool "${q.tool}" of "${q.system}" from the plugin` : 'the tools of the plugin';
  const skill = q.skill ? ` (skill "${q.skill}")` : '';
  return `${question}\n\nAnswer with ${with_} "${plugin}"${skill}. Use it even if other tools look similar.`;
}

/** Where a person connects their account to one system of one plugin. */
export interface Door {
  /** The ID of the connection, and its name. */
  connection: string;
  name: string;
  /** The short name that the connection has in the plugin. */
  key: string;
  url: string;
}

/** Microsoft's own page for this. Copilot gives out the same address when a question has to wait for the sign-in. */
const DOORS = 'https://substrate.office.com/copilotconnectors';

/** Whether people connect their account before Copilot can use a connection. */
export const needsAccount = (c: Connection): boolean => isManaged(c.path) || isPublished(c) || c.signIn.kind !== 'none';

export function doorsOf(
  plugin: Pick<Plugin, 'connections' | 'copilotId' | 'shareLink'>,
  all: Connection[],
  person: { id: string; tenantId: string },
): Door[] {
  const own = connectionsOf(plugin, all);
  const keys = connectorKeys(own);
  return own.flatMap((c, i) => {
    if (!needsAccount(c)) return [];
    const id = btoa(JSON.stringify({ p: plugin.copilotId, c: keys[i] }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    // A plugin that was deployed by an older Studio: its page in Copilot has the same button.
    const url = plugin.copilotId
      ? `${DOORS}/${person.id}@${person.tenantId}/auth/?connectorId=${id}`
      : plugin.shareLink || 'https://m365.cloud.microsoft/cowork';
    return [{ connection: c.id, name: c.displayName, key: keys[i]!, url }];
  });
}

/** What an answer proves about a person's connections: true for one that works, false for one that still waits. */
export function doorsSeen(
  run: CopilotRun,
  { titleId, copilotId }: Pick<Plugin, 'titleId' | 'copilotId'>,
  doors: Door[],
): Record<string, boolean> {
  const seen: Record<string, boolean> = {};
  for (const { key, name } of doors) {
    const used = run.calls.some(
      (c) =>
        (c.titleId === titleId && c.connector === key && c.status >= 200 && c.status < 300) ||
        (c.confirmed === true && c.system === name),
    );
    if (used) seen[key] = true;
    const { pause } = run;
    if (pause?.kind !== 'sign-in') continue;
    const mine =
      copilotId && pause.plugin ? pause.plugin === copilotId && pause.connector === key : pause.name === name;
    if (mine) seen[key] = false;
  }
  return seen;
}

/** Where a plugin sends its calls. A call to the same address is the same system, whichever plugin brought it. */
export const addressesOf = (plugin: Pick<Plugin, 'connections'>, all: Connection[]): string[] =>
  connectionsOf(plugin, all)
    .map((c) => endpointOf(c))
    .filter(Boolean);
