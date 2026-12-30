/*
 * Tests every address in the lists of systems again, the way Copilot or a gateway would call it: `npm run catalog`. It
 * signs in nowhere and changes nothing. `npm run catalog -- --save` also keeps what it saw, with today's date.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parse } from 'yaml';
import {
  type ApiEntry,
  blanksIn,
  canConnect,
  count,
  discoverMcp,
  exampleIn,
  fillIn,
  type McpEntry,
  ownSpec,
  type SystemList,
  wayOf,
} from '../src/index.ts';

const AT_ONCE = 8;
const SEEN = { ready: 'open', 'sign-in': 'sign-in', 'not-mcp': 'other', unreachable: 'silent' } as const;
const WORDS: Record<string, string> = {
  open: 'answers without a sign-in',
  'sign-in': 'asks for a sign-in',
  other: "doesn't answer like an MCP server",
  silent: "can't be reached",
};

const web = new URL('../../../apps/web/public/', import.meta.url);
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
    return { seen: asksLater ? e.seen : SEEN[found.outcome], tools: found.tools.length, way: wayOf(found.signIn) };
  };
  let now = await look();
  // One bad moment isn't a change.
  if (now.seen !== e.seen) now = await look();
  if (now.seen !== e.seen) {
    findings.push(`${e.name} ${WORDS[now.seen]}. Before, it ${WORDS[e.seen]}. ${e.url}`);
    // Only a person can tell what an address that went silent means.
    if (now.seen !== 'silent') e.seen = now.seen;
  }
  if (now.seen === 'sign-in' && now.way !== e.way) {
    findings.push(`${e.name} signs people in by "${now.way}". Before, it was "${e.way ?? 'not known'}".`);
    e.way = now.way;
  }
  if (now.seen === 'open' && now.tools !== (e.tools ?? 0)) {
    findings.push(`${e.name} lists ${count(now.tools, 'tool')}. Before, it was ${e.tools ?? 0}.`);
    e.tools = now.tools;
  }
}

interface Operation {
  'x-reads'?: boolean;
  parameters?: { name: string; in: string; required?: boolean; description?: string }[];
}
interface Description {
  'x-headers'?: Record<string, string>;
  paths: Record<string, Record<string, Operation>>;
}

/** Tries the tools of a REST API that only look something up, until one shows whether the API wants a sign-in. */
async function testApi(e: ApiEntry): Promise<void> {
  const doc = parse(readFileSync(new URL(`.${ownSpec(e)}`, web), 'utf8')) as Description;
  const headers = {
    accept: 'application/json',
    'content-type': 'application/json',
    'user-agent': 'Copilot-Connector-Studio/1.0',
    ...Object.fromEntries(
      Object.entries(doc['x-headers'] ?? {}).map(([name, value]) => [
        name.toLowerCase(),
        fillIn(value, { contact: 'Contoso admin@contoso.com' }),
      ]),
    ),
  };
  const all = Object.entries(doc.paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(([method, o]) => ({ path, method, reads: method === 'get' || o['x-reads'], ...o })),
  );
  // Where one tool does everything, an empty request from nobody can't change anything either.
  const tries = all.some((o) => o.reads) ? all.filter((o) => o.reads) : all.slice(0, 1);
  let last = '';
  for (const { path, method, parameters = [] } of tries) {
    const needed = parameters.filter((p) => p.required);
    const own = Object.fromEntries(needed.map((p) => [p.name, encodeURIComponent(exampleIn(p.description) || 'test')]));
    const url = new URL(`${e.url}${fillIn(path, own)}`);
    for (const p of needed) if (p.in === 'query') url.searchParams.set(p.name, exampleIn(p.description) || 'test');
    const [status, text] = await fetch(url, {
      method: method.toUpperCase(),
      headers,
      signal: AbortSignal.timeout(20_000),
      ...(method === 'get' ? {} : { body: '{}' }),
    }).then(
      async (r) => [r.status, await r.text()] as const,
      (error: Error) => [0, error.message] as const,
    );
    // A few answer "200" to everybody, and say in the text that nobody has signed in.
    if (status === 401 || status === 403 || /"not_authed"/.test(text)) return keep('sign-in');
    if (status >= 200 && status < 300) return keep('open');
    last = `${status} for ${method.toUpperCase()} ${url}`;
  }
  findings.push(`${e.name} doesn't answer the way its description says: ${last}`);

  function keep(seen: 'open' | 'sign-in') {
    // Whoever reads "No sign-in" in the list wants to believe it.
    if ((seen === 'open') !== (e.needs === 'nothing'))
      findings.push(`${e.name} ${WORDS[seen]}. The list says otherwise.`);
    e.seen = seen;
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
const possible = apis.entries.filter(canConnect);
const callable = possible.filter((e) => !blanksIn(e.url).length);
for (const e of possible) if (!callable.includes(e)) e.seen = 'pattern';
const links = [...servers.entries, ...apis.entries].flatMap((e) => [
  ...(e.docs ? [{ name: e.name, what: 'documentation', url: e.docs }] : []),
  ...('spec' in e && e.spec.startsWith('https:') ? [{ name: e.name, what: 'description', url: e.spec }] : []),
]);

console.log(
  `Testing ${count(reachable.length, 'MCP server')}, ${count(callable.length, 'REST API')} and ${count(links.length, 'link')}. This takes a minute or two.`,
);
await each(reachable, testServer);
await each(callable, testApi);
await each(links, ({ name, what, url }) => testLink(name, what, url));

const rest = servers.entries.length - reachable.length + possible.length - callable.length;
console.log(`${rest} more have no address, or one that each customer completes, so they weren't called.\n`);
console.log(findings.length ? findings.sort().join('\n') : 'Nothing has changed.');

if (process.argv.includes('--save')) {
  const tested = new Date().toISOString().slice(0, 10);
  write('mcp-servers', { ...servers, tested });
  write('rest-apis', { ...apis, tested });
  console.log('\nSaved. Read the difference before you commit it: what a system needs is still a decision for you.');
} else if (findings.length) {
  console.log('\nNothing was saved. To keep what was seen, run: npm run catalog -- --save');
}
