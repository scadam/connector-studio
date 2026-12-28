/*
 * Tests every address in the lists of systems again, the way Copilot would call it: `npm run catalog`. It signs in
 * nowhere, runs no tool and changes nothing. `npm run catalog -- --save` also keeps what it saw, with today's date.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { type ApiEntry, blanksIn, count, discoverMcp, type McpEntry, type SystemList } from '../src/index.ts';

const AT_ONCE = 8;
const SEEN = { ready: 'open', 'sign-in': 'sign-in', 'not-mcp': 'other', unreachable: 'silent' } as const;
const WORDS: Record<string, string> = {
  open: 'answers without a sign-in',
  'sign-in': 'asks for a sign-in',
  other: "doesn't answer like an MCP server",
  silent: "can't be reached",
};

const fileOf = (name: string) => new URL(`../data/${name}.json`, import.meta.url);
const read = <E>(name: string) => JSON.parse(readFileSync(fileOf(name), 'utf8')) as SystemList<E>;
const write = <E>(name: string, { tested, entries }: SystemList<E>) => {
  // One entry on each line, so a change shows exactly which system it is about.
  const lines = entries.map((e) => `    ${JSON.stringify(e)}`).join(',\n');
  writeFileSync(fileOf(name), `{\n  "tested": ${JSON.stringify(tested)},\n  "entries": [\n${lines}\n  ]\n}\n`);
};

/** Does the work for all items, a few at a time. */
async function each<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  const worker = async () => {
    for (let item = queue.shift(); item; item = queue.shift()) await work(item);
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
}

const findings: string[] = [];

async function testServer(e: McpEntry): Promise<void> {
  const look = async () => {
    const found = await discoverMcp(e.url, fetch);
    // Some servers list their tools to anyone, and ask for a sign-in when one is used. The list knows which those are.
    const asksLater = found.signIn.offers !== null && e.seen === 'sign-in';
    return { seen: asksLater ? e.seen : SEEN[found.outcome], tools: found.tools.length };
  };
  let now = await look();
  // One bad moment isn't a change.
  if (now.seen !== e.seen) now = await look();
  if (now.seen !== e.seen) {
    findings.push(`${e.name} ${WORDS[now.seen]}. Before, it ${WORDS[e.seen]}. ${e.url}`);
    // Only a person can tell what an address that went silent means.
    if (now.seen !== 'silent') e.seen = now.seen;
  }
  if (now.seen === 'open' && now.tools !== (e.tools ?? 0)) {
    findings.push(`${e.name} lists ${count(now.tools, 'tool')}. Before, it was ${e.tools ?? 0}.`);
    e.tools = now.tools;
  }
}

async function testLink(name: string, what: string, url: string): Promise<void> {
  const signal = AbortSignal.timeout(20_000);
  const status = await fetch(url, { signal, headers: { accept: '*/*' } }).then(
    (r) => (void r.body?.cancel(), r.status),
    () => 0,
  );
  // Other refusals are aimed at programs like this one. A person's browser still gets the page.
  if (status === 0 || status === 404 || status === 410) {
    findings.push(`${name}: its ${what} ${status ? 'is gone' : "can't be reached"}. ${url}`);
  }
}

const servers = read<McpEntry>('mcp-servers');
const apis = read<ApiEntry>('rest-apis');
const reachable = servers.entries.filter((e) => e.url && !blanksIn(e.url).length);
const links = [...servers.entries, ...apis.entries].flatMap((e) => [
  ...(e.docs ? [{ name: e.name, what: 'documentation', url: e.docs }] : []),
  ...('spec' in e && e.spec.startsWith('https:') ? [{ name: e.name, what: 'description', url: e.spec }] : []),
]);

console.log(
  `Testing ${count(reachable.length, 'MCP server')} and ${count(links.length, 'link')}. This takes a minute or two.`,
);
await each(reachable, testServer);
await each(links, ({ name, what, url }) => testLink(name, what, url));

const rest = servers.entries.length - reachable.length;
console.log(`${rest} more servers have no address, or one that each customer completes, so they weren't called.\n`);
console.log(findings.length ? findings.sort().join('\n') : 'Nothing has changed.');

if (process.argv.includes('--save')) {
  const tested = new Date().toISOString().slice(0, 10);
  write('mcp-servers', { ...servers, tested });
  write('rest-apis', { ...apis, tested });
  console.log('\nSaved. Read the difference before you commit it: what a system needs is still a decision for you.');
} else if (findings.length) {
  console.log('\nNothing was saved. To keep what was seen, run: npm run catalog -- --save');
}
