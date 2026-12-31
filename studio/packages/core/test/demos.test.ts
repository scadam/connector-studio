import { describe, expect, it } from 'vitest';
import exported from '../data/demos.json';
import {
  answerLines,
  checkConnection,
  connectDemo,
  type Demo,
  demoAt,
  type DemoData,
  demoName,
  demoPlugin,
  demoPluginName,
  type DemoScreen,
  demoSlug,
  demoTool,
  type DemoWay,
  fieldLabel,
  firstLook,
  groupsOf,
  latestChanges,
  PATHS,
  Rules,
  type Vendor,
} from '../src/index.ts';

const demos = exported as unknown as Demo[];
const place = {
  host: 'https://demo.contoso.com',
  scope: 'api://demo/Tools.Access',
  gateway: {
    id: '/gateways/gw',
    name: 'gw',
    kind: 'ai-gateway' as 'ai-gateway' | 'api-management',
    tier: '',
    hostname: 'gw.ai.gateway.azure.com',
  },
};
const me = { id: 'me', name: 'Me', upn: 'me@contoso.com' };
const stops = (c: ReturnType<typeof connectDemo>) =>
  checkConnection({ ...c, business: { ...c.business, owner: me } }, Rules.parse({}))
    .filter((x) => x.level === 'stop')
    .map((x) => x.title);

/** Every way that the Studio offers: a system behind the customer's gateway can be private as well. */
const WAYS: DemoWay[] = [
  ...PATHS.map((path) => ({ path, inside: path === 'extended' })),
  { path: 'gateway', inside: true },
  { path: 'registered', inside: true },
  { path: 'gateway', inside: false, apim: true },
  { path: 'gateway', inside: false, vendor: 'kong' },
  { path: 'registered', inside: false, vendor: 'litellm' },
  { path: 'managed', inside: false, registered: true },
  { path: 'extended', inside: true, registered: true },
];
const other = (product: Vendor) => ({ kind: 'other' as const, product });
/** What setup makes for the second path. */
const apim = { ...place.gateway, kind: 'api-management' as const, tier: 'Consumption' };

describe('connecting a demo', () => {
  it('needs nothing else before it can be approved, on any path and with every tool on', () => {
    for (const demo of demos) {
      for (const way of WAYS) {
        const { path, vendor } = way;
        const own = way.apim ? apim : /direct|managed/.test(path) ? null : place.gateway;
        const c = connectDemo(demo, way, { ...place, tenantId: 'tenant', gateway: vendor ? other(vendor) : own });
        // Agent 365 gives a registered system its permission.
        if (way.registered) c.signIn.scopes = ['app/Tools.ListInvoke.All'];
        expect([demo.id, path, ...stops(c)]).toEqual([demo.id, path]);
        // Nothing is promised that this gateway can't do.
        if (way.apim) expect(c.protection).toMatchObject({ purview: 'off', callsPerMinute: 0 });
        expect(c.tools.every((t) => t.enabled && t.accessFrom === 'server')).toBe(true);
        expect(c.system.reachable).toBe(way.inside ? 'private' : 'internet');
      }
    }
  });

  it('is an exception for made-up data only', () => {
    const c = connectDemo(demos[0]!, { path: 'direct' }, { ...place, gateway: null });
    expect(stops({ ...c, demo: '' })).toEqual(["“Direct to the MCP server” can't be used here"]);
  });

  it('leaves deleting off when the organization forbids it', () => {
    const demo = demos.find((d) => d.tools.some((t) => t.annotations?.destructiveHint))!;
    const off = connectDemo(demo, { path: 'gateway' }, place, true).tools.filter((t) => !t.enabled);
    expect(off.length).toBeGreaterThan(0);
    expect(off.every((t) => t.access === 'destructive')).toBe(true);
  });

  it('keeps every name short enough for Microsoft 365 and for AI models', () => {
    for (const demo of demos) {
      for (const way of WAYS) {
        const { path, vendor } = way;
        const named = { demo: demo.id, gateway: vendor ? other(vendor) : null };
        const longest = Math.max(...demo.tools.map((t) => demoTool(named, t.name).length));
        expect(demoName(demo, way).length).toBeLessThanOrEqual(60);
        expect(demoPluginName(demo, way).length).toBeLessThanOrEqual(30);
        expect(demoPluginName(demo, way)).toMatch(/\(demo.*\)$/);
        expect(demoPlugin(demo, way, 'c1').summary.length).toBeLessThanOrEqual(80);
        // On a gateway, the namespace goes in front of the tool.
        const prefix = `mcp__${demoSlug(demo.id, way)}__${vendor || /direct|managed|extended/.test(path) ? '' : 'demo_'}`;
        expect([demo.id, path, prefix.length + longest <= 64]).toEqual([demo.id, path, true]);
      }
    }
  });

  it('has a question that proves it works without changing anything', () => {
    for (const demo of demos) {
      const look = firstLook(demo);
      expect(demo.tools.find((t) => t.name === look?.tool)?.annotations?.readOnlyHint, demo.id).toBe(true);
    }
  });
});

describe('knowing a demo by its address', () => {
  const ids = new Set(['workday']);
  const at = (url: string) => demoAt(url, ['https://demo.contoso.com', ''], ids);

  it('trusts only the Studio’s own hosts', () => {
    expect(at('https://demo.contoso.com/workday/mcp')).toBe('workday');
    expect(at('https://demo.contoso.com.evil.example/workday/mcp')).toBe('');
    expect(at('https://evil.example/workday/mcp')).toBe('');
    expect(at('https://demo.contoso.com/workday/mcp/other')).toBe('');
    expect(at('https://demo.contoso.com/unknown/mcp')).toBe('');
    expect(at('not an address')).toBe('');
  });
});

describe('showing records', () => {
  const screen: DemoScreen = {
    title: 'Tasks',
    table: 'tasks',
    columns: [{ title: 'Task', field: 'name', kind: 'text', under: '' }],
    group: 'state',
    order: ['New', 'Doing', 'Done'],
    board: true,
    sort: '-rank',
    only: { board: 'A' },
    count: 3,
  };
  const change = { table: 'tasks', key: '1', at: '', by: 'Adele', tool: 't', title: 'T' };
  const data: DemoData = {
    system: 'x',
    start: '2027-01-04',
    today: '2027-01-04',
    me: 'Adele',
    job: 'Director',
    asks: [],
    changed: true,
    changes: [
      { ...change, kind: 'added', fields: [] },
      { ...change, kind: 'changed', fields: ['state'] },
      { ...change, key: '2', kind: 'changed', fields: ['name'] },
      { ...change, key: '2', kind: 'changed', fields: ['state'] },
    ],
    tables: {
      tasks: {
        1: { name: 'One', board: 'A', state: 'Done', rank: 1, due: '2027-01-10', at: '2027-01-03T08:00:00Z' },
        2: { name: 'Two', board: 'A', state: 'Odd', rank: 9 },
        3: { name: 'Three', board: 'A', state: 'Done', rank: 5 },
        4: { name: 'Elsewhere', board: 'B', state: 'New', rank: 2 },
      },
    },
  };

  it('keeps the order of a board, with its empty columns, and puts unknown groups last', () => {
    expect(groupsOf(screen, data).map((g) => [g.name, g.rows.map((r) => r.key)])).toEqual([
      ['New', []],
      ['Doing', []],
      ['Done', ['3', '1']],
      ['Odd', ['2']],
    ]);
    expect(groupsOf({ ...screen, board: false }, data).map((g) => g.name)).toEqual(['Done', 'Odd']);
  });

  it('names fields in words that people use', () => {
    const names = ['displayFinancialStatus', 'opened_at', 'hs_next_step', 'Loss_Reason__c', 'Campaign.Name', 'ship-to'];
    expect(names.map(fieldLabel)).toEqual([
      'Display financial status',
      'Opened at',
      'Next step',
      'Loss reason',
      'Campaign',
      'Ship to',
    ]);
    expect(fieldLabel('SupplierInvoiceIDByInvcgParty')).toBe("Supplier's invoice number");
    expect(fieldLabel('sentDateTime')).toBe('Sent');
  });

  it('lays out an answer so that each record starts with what it is called', () => {
    const answer = {
      total: 2,
      note: '',
      orders: [{ number: 'A1', supplier: { name: 'Litware' } }, { number: 'A2' }],
      tags: ['x', 'y'],
    };
    expect(answerLines(answer).map((l) => [l.depth, l.label, l.value, l.first])).toEqual([
      [0, 'Total', 2, false],
      [0, 'Orders', undefined, false],
      [1, 'Number', 'A1', true],
      [2, 'Supplier', undefined, false],
      [3, 'Name', 'Litware', false],
      [1, 'Number', 'A2', true],
      [0, 'Tags', ['x', 'y'], false],
    ]);
  });

  it('sums up the changes of each record', () => {
    const latest = latestChanges(data);
    expect(latest.get('tasks/1')?.kind).toBe('added');
    expect(latest.get('tasks/2')?.fields).toEqual(['name', 'state']);
  });
});
