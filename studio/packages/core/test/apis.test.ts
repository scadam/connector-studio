import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import list from '../data/rest-apis.json';
import servers from '../data/mcp-servers.json';
import {
  ApiEntry,
  asksOf,
  blanksIn,
  canConnect,
  compileToolServer,
  discoverOpenApi,
  fillIn,
  fillInAll,
  HttpsUrl,
  McpEntry,
  ownSpec,
  subsetSpec,
} from '../src/index.ts';
import { azure, connection } from './fixtures.ts';

/*
 * Whoever picks a REST API from the list gets its tools and its address from the Studio, and needs only what the list
 * says. These tests keep it that way for every entry.
 */

const web = new URL('../../../apps/web/public/', import.meta.url);
const entries = list.entries.map((e) => ApiEntry.parse(e));
const possible = entries.filter(canConnect);
const sourceOf = (e: ApiEntry) => readFileSync(new URL(`.${ownSpec(e)}`, web), 'utf8');
const all = possible.map((e) => ({ e, source: sourceOf(e), found: discoverOpenApi(sourceOf(e)) }));
const named = all.map((x) => [x.e.name, x] as const);

/** What a customer enters. Every hint is short enough to be read, and every question is asked for a reason. */
const answers = (e: { asks?: Record<string, string> }) =>
  Object.fromEntries(Object.keys(e.asks ?? {}).map((ask) => [ask, ask === 'port' ? '50000' : `my-${ask}.example.com`]));

const textsIn = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(textsIn) : [];

describe('a REST API from the list', () => {
  it('has a description, unless nobody can connect it yet', () => {
    const files = readdirSync(new URL('./apis/', web)).map((f) => `/apis/${f}`);
    const used = new Set(possible.map(ownSpec));
    expect(files.filter((f) => !used.has(f))).toEqual([]);
    for (const e of entries.filter((x) => !canConnect(x))) {
      expect([e.name, e.needs, e.note !== '', e.tools]).toEqual([e.name, 'later', true, undefined]);
    }
  });

  it.each(named)('%s: offers a few tools that say what they do', (_, { e, found }) => {
    expect([e.tools, e.changing]).toEqual([found.tools.length, found.tools.filter((t) => t.access !== 'read').length]);
    expect(found.tools.length).toBeGreaterThan(0);
    expect(found.tools.length).toBeLessThan(10);
    expect(found.warnings).toEqual([]);
    for (const t of found.tools) {
      expect(t.name).toMatch(/^[a-z][a-z0-9_]{2,31}$/);
      // The Studio says for sure what a tool does, so nobody has to trust a guess.
      expect([t.name, t.accessFrom]).toEqual([t.name, 'server']);
      expect(t.title.length, t.name).toBeGreaterThan(5);
      expect(t.description.length, t.name).toBeGreaterThan(30);
      expect(t.description, t.name).not.toMatch(/…$|undefined|\bplease\b/i);
      const inputs = Object.entries(
        t.inputSchema.properties as Record<string, { type?: string; description?: string }>,
      );
      expect(inputs.length, t.name).toBeLessThan(9);
      expect(inputs.filter(([, s]) => !s.type).map(([name]) => `${t.name} ${name}`)).toEqual([]);
    }
  });

  it.each(named)('%s: is handed to a gateway just as it is written', (_, { e, source, found }) => {
    const names = found.tools.map((t) => t.name);
    // Whatever the gateway can't do would be rewritten on the way, so nothing may change when it is read again.
    expect(discoverOpenApi(JSON.stringify(subsetSpec(source, names, e.url))).tools.map((t) => t.inputSchema)).toEqual(
      found.tools.map((t) => t.inputSchema),
    );
    const { paths } = parse(source) as { paths: Record<string, Record<string, { parameters?: { schema: object }[] }>> };
    const odd = Object.values(paths).flatMap((item) =>
      Object.values(item).flatMap((o) =>
        (o.parameters ?? []).filter((p) => /array|boolean|object/.test(JSON.stringify(p.schema))),
      ),
    );
    expect(odd).toEqual([]);
  });

  it.each(named)('%s: asks for everything that only the customer knows', (_, { e, found }) => {
    const { signIn } = found;
    const needed = new Set([e.url, ...textsIn({ ...signIn, keys: [] })].flatMap(blanksIn));
    expect(Object.keys(e.asks ?? {}).sort()).toEqual([...needed].sort());
    if (!ownSpec(e).includes('sap-s4hana')) expect(found.baseUrl).toBe(e.url);
    expect(HttpsUrl.safeParse(fillIn(e.url, answers(e))).success).toBe(true);
  });

  it.each(named)('%s: signs in the way the list says, and one that a gateway can do', (_, { e, source, found }) => {
    const { kind, scopes, headers, tokenEndpoint } = found.signIn;
    expect(kind).toBe(
      { nothing: 'none', key: 'api-key', admin: /entra/i.test(e.signIn) ? 'entra' : 'oauth' }[e.needs as 'key'],
    );
    // An Azure AI Gateway always sends a permission along, and it can't add other headers to a token.
    if (kind === 'oauth' && tokenEndpoint) expect([scopes.length > 0, headers]).toEqual([true, []]);
    const filled = fillInAll(found.signIn, answers(e));
    const c = connection({
      system: { kind: 'openapi', url: fillIn(e.url, answers(e)) } as never,
      gateway: azure,
      path: 'gateway',
      signIn: {
        ...connection().signIn,
        ...filled,
        clientId: 'app',
        tokenEndpoint: filled.tokenEndpoint || 'https://a.example.com/t',
        scopes: filled.scopes.length ? filled.scopes : ['any'],
      },
      tools: found.tools,
    });
    const secret = asksOf(c.signIn)
      .map((ask) => `${ask}!`)
      .join('\n');
    const spec = JSON.stringify(
      subsetSpec(
        source,
        found.tools.map((t) => t.name),
        c.system.url,
      ),
    );
    const body = compileToolServer(c, {
      mode: 'live',
      secret,
      exchange: { applicationId: 'x', identityClientId: 'y' },
      spec,
    });
    expect(textsIn(body).flatMap(blanksIn)).toEqual([]);
  });
});

describe('an address with blanks', () => {
  it('always comes with a hint where to find the missing part', () => {
    const both = [...entries.filter(canConnect), ...servers.entries.map((e) => McpEntry.parse(e)).filter(canConnect)];
    expect(
      both.flatMap((e) =>
        blanksIn(e.url)
          .filter((b) => !e.asks?.[b])
          .map((b) => `${e.name}: ${b}`),
      ),
    ).toEqual([]);
  });
});
