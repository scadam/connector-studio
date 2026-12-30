import { type ApiEntry, canConnect, type McpEntry, NEEDS } from './catalog.ts';
import { canUse, type ConnectorEntry, USES } from './connectors.ts';
import type { DemoSummary } from './demos.ts';
import type { Connection } from './model.ts';
import { closeTo, nameParts, squash } from './words.ts';

/*
 * One search for everything that somebody could connect. The same system is often in several lists, and connected
 * already. People look for its name, so it is one result, with every way to it.
 */

export type FoundWay =
  | { kind: 'connected'; connection: Connection }
  | { kind: 'mcp'; entry: McpEntry }
  | { kind: 'connector'; entry: ConnectorEntry }
  | { kind: 'api'; entry: ApiEntry }
  | { kind: 'demo'; demo: DemoSummary };

/** The order in which people see them: what is there first, then what is the least work. */
const KINDS: FoundWay['kind'][] = ['connected', 'mcp', 'connector', 'api', 'demo'];

export interface FoundSystem {
  key: string;
  name: string;
  /** What kind of work it is for. Empty when no list says it. */
  area: string;
  does: string;
  ways: FoundWay[];
}

export interface Findable {
  mcp: readonly McpEntry[];
  api: readonly ApiEntry[];
  connectors: readonly ConnectorEntry[];
  demos: readonly DemoSummary[];
  connections: readonly Connection[];
}

const nameOf = (w: FoundWay): string =>
  w.kind === 'connected'
    ? nameParts(w.connection.displayName).system
    : w.kind === 'demo'
      ? w.demo.product
      : w.entry.name;

/** Everything else that somebody may type to find it. */
const aboutOf = (w: FoundWay): string =>
  w.kind === 'connected'
    ? `${w.connection.description} ${w.connection.system.publisher}`
    : w.kind === 'demo'
      ? `${w.demo.vendor} ${w.demo.area} ${w.demo.about}`
      : w.kind === 'connector'
        ? (w.entry.by ?? '')
        : `${w.entry.vendor} ${w.entry.area} ${w.entry.does}`;

/** Whether somebody can really take this way today. */
export const canTake = (w: FoundWay): boolean =>
  w.kind === 'mcp' || w.kind === 'api' ? canConnect(w.entry) : w.kind === 'connector' ? canUse(w.entry) : true;

/** "monday.com" is "monday" in one list and "mondaycom" in another. */
const namesOf = (name: string) => [squash(name), squash(name.replace(/\.com$/i, ''))];
const isSame = (a: string, b: string) => namesOf(a).some((n) => namesOf(b).includes(n));

/** Every system once, with all of its ways. A demo and the real system that it stands for are the same one. */
export function systemsOf({ mcp, api, connectors, demos, connections }: Findable): FoundSystem[] {
  const all = new Map<string, FoundSystem>();
  const known = new Map(demos.flatMap((d) => namesOf(d.product).map((n) => [n, `demo ${d.id}`] as const)));
  const byEntry = new Map<string, string>();
  const keyOf = (name: string, demo = '') => {
    const plain = squash(nameParts(name).system);
    return demo ? `demo ${demo}` : (known.get(plain) ?? plain);
  };
  const add = (key: string, way: FoundWay, area: string, does: string) => {
    const s = all.get(key) ?? { key, name: nameParts(nameOf(way)).system, area: '', does: '', ways: [] };
    all.set(key, { ...s, area: s.area || area, does: s.does || does, ways: [...s.ways, way] });
  };
  for (const demo of demos) add(`demo ${demo.id}`, { kind: 'demo', demo }, demo.area, demo.about);
  for (const [kind, list] of [
    ['mcp', mcp],
    ['api', api],
  ] as const) {
    for (const entry of list) {
      const key = keyOf(entry.name, entry.demo);
      byEntry.set(entry.id, key);
      // One without an address isn't a way to anything.
      if (entry.needs !== 'absent') add(key, { kind, entry } as FoundWay, entry.area, entry.does);
    }
  }
  for (const entry of connectors) {
    add(keyOf(entry.name), { kind: 'connector', entry }, '', entry.by ? `Connector by ${entry.by}` : '');
  }
  for (const connection of connections) {
    if (connection.state === 'retired') continue;
    const key = byEntry.get(connection.system.entry) ?? keyOf(connection.displayName, connection.demo);
    add(key, { kind: 'connected', connection }, '', connection.description);
  }
  const order = (w: FoundWay) => (canTake(w) ? 0 : 10) + KINDS.indexOf(w.kind);
  return [...all.values()].map((s) => {
    const some = s.ways.some(canTake);
    // A connector that Copilot can't use says nothing new next to a way that works.
    const ways = s.ways.filter((w) => w.kind !== 'connector' || canTake(w) || !some);
    return { ...s, ways: ways.sort((a, b) => order(a) - order(b)) };
  });
}

/** How well a name fits what somebody typed. The lower, the better, and null when it doesn't. */
function fitOf(name: string, wanted: string): number | null {
  const plain = squash(name);
  if (plain === wanted) return 0;
  const words = name.split(/[^\p{L}\p{N}]+/u).map(squash);
  if (plain.startsWith(wanted) || words.includes(wanted)) return 1;
  if (words.some((word) => word.startsWith(wanted))) return 2;
  return wanted.length > 2 && plain.includes(wanted) ? 3 : null;
}

/** How much stands between somebody and a working connection, on the easiest way. */
const effortOf = (s: FoundSystem): number =>
  Math.min(
    ...s.ways.map((w) =>
      !canTake(w)
        ? 9
        : w.kind === 'connected'
          ? 0
          : w.kind === 'connector'
            ? 1 + USES.indexOf(w.entry.how)
            : w.kind === 'demo'
              ? 1
              : NEEDS.indexOf(w.entry.needs),
    ),
  );

/** With fewer names than this, the words may well be about a kind of work, such as "finance". */
const FEW = 6;

/** Systems with this name, the best match first, then what is about it. When nothing is, it's probably a typo. */
export function findSystems(all: readonly FoundSystem[], text: string): { found: FoundSystem[]; guessed: boolean } {
  const wanted = squash(text);
  if (!wanted) return { found: [], guessed: false };
  // Of all connectors, most people only know those that Microsoft makes. The other lists have well-known systems only.
  const rare = (s: FoundSystem) => Number(!s.ways.some((w) => w.kind !== 'connector' || w.entry.by === 'Microsoft'));
  const easiest = (a: FoundSystem, b: FoundSystem) =>
    rare(a) - rare(b) ||
    effortOf(a) - effortOf(b) ||
    b.ways.length - a.ways.length ||
    a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
  const named = all.flatMap((s) => {
    const [best] = s.ways
      .flatMap((w) => {
        const name = nameOf(w);
        const fit = fitOf(name, wanted);
        return fit === null ? [] : [{ name: w.kind === 'connector' ? nameParts(name).system : name, fit }];
      })
      .sort(
        (a, b) =>
          a.fit - b.fit || Number(b.name === s.name) - Number(a.name === s.name) || a.name.length - b.name.length,
      );
    // Somebody who looks for "Atlassian" should find that name, although the demo is called "Jira".
    return best ? [{ system: isSame(best.name, s.name) ? s : { ...s, name: best.name }, fit: best.fit }] : [];
  });
  named.sort((a, b) => a.fit - b.fit || easiest(a.system, b.system));
  // Who types the name of something that Copilot can't use yet wants to know that. In any other search, it comes last.
  const useless = (n: { system: FoundSystem; fit: number }) => n.fit > 0 && !n.system.ways.some(canTake);
  const found = named.filter((n) => !useless(n)).map((n) => n.system);
  if (named.length < FEW) {
    const words = text.trim().toLowerCase().split(/\s+/);
    const known = new Set(named.map((n) => n.system.key));
    const about = all.filter(
      (s) =>
        !known.has(s.key) &&
        s.ways.some((w) => {
          const said = `${nameOf(w)} ${aboutOf(w)}`.toLowerCase().split(/[^\p{L}\p{N}]+/u);
          return words.every((word) => said.some((x) => x.startsWith(word)));
        }),
    );
    found.push(...about.sort(easiest));
  }
  found.push(...named.filter(useless).map((n) => n.system));
  return found.length ? { found, guessed: false } : { found: closeTo(all, (s) => s.name, text), guessed: true };
}
