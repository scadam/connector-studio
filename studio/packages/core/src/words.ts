/** "1 tool", "5 tools", "1,204 calls". */
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** "HR", "HR and sales", "HR, sales and finance". */
export const listOf = (items: readonly string[]): string =>
  items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : (items[0] ?? '');

/** Shortens a text to whole words. */
export function shorten(text: string, max: number): string {
  if (text.length <= max) return text;
  const room = text.slice(0, max);
  return `${room.slice(0, Math.max(room.lastIndexOf(' '), 0) || max - 1).replace(/[\s,;:.-]+$/, '')}…`;
}

const SHORT = /\b(id|sla|sku|po|iban|vat|url|hr|crm|api)\b/g;

/** A name from a program in words: `get_leave_balance` and `orderStatus` become "Get leave balance" and "Order status". */
export function inWords(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])|([A-Z]+)([A-Z][a-z])/g, '$1$3 $2$4')
    .replace(/[_./-]+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(SHORT, (w) => w.toUpperCase());
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Splits "Contoso HR and CRM (private)" into the system and what sets this connection to it apart. */
export function nameParts(name: string): { system: string; note: string } {
  const [, system = name, note = ''] = /^(\S.*?)\s*\(([^()]+)\)$/.exec(name.trim()) ?? [];
  return { system, note };
}

// ---- Finding something by its name ----------------------------------------------------------------------------------

/** Only letters and digits, so "S/4 HANA", "S4HANA" and "s/4hana" are the same name. */
export const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** How many letters somebody has to add, drop, change or swap with the next one to turn one word into the other. */
function typos(a: string, b: string): number {
  const cost = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i && j ? 0 : i + j)),
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const [above, two, row] = [cost[i - 1]!, cost[i - 2], cost[i]!];
      row[j] = Math.min(above[j]! + 1, row[j - 1]! + 1, above[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (two && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j]!, two[j - 2]! + 1);
    }
  }
  return cost[a.length]![b.length]!;
}

/** What somebody probably meant by a name that nothing has: the closest ones. A short name may have one typo, a long one two. */
export function closeTo<T>(items: readonly T[], nameOf: (item: T) => string, text: string): T[] {
  const wanted = squash(text);
  if (wanted.length < 4) return [];
  const rated = items.map((item) => {
    const words = nameOf(item)
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
    // People leave out words, so any few of them in a row count as the name.
    const names = words.flatMap((_, from) => [1, 2, 3, 4].map((n) => squash(words.slice(from, from + n).join(''))));
    const near = names.filter((n) => Math.abs(n.length - wanted.length) < 3).map((n) => typos(wanted, n));
    return { item, typos: Math.min(...near) };
  });
  const fewest = Math.min(...rated.map((r) => r.typos));
  return fewest <= (wanted.length < 7 ? 1 : 2) ? rated.filter((r) => r.typos === fewest).map((r) => r.item) : [];
}
