import { describe, expect, it } from 'vitest';
import exported from '../data/demos.json' with { type: 'json' };
import {
  type Connection,
  type Demo,
  EXAMPLES,
  exampleAt,
  haveOf,
  type Part,
  partKey,
  PATHS,
  planOf,
  PluginInput,
  RECIPES,
  recipeOf,
  type Shared,
  sharedOf,
  systemOf,
  waysTo,
  whyNot,
  WorkspaceInput,
} from '../src/index.ts';
import { connection } from './fixtures.ts';

const demos = exported as unknown as Demo[];
const names = new Map(demos.map((d) => [d.id, d.product]));
const all: Shared = {
  gateway: { registered: true },
  apim: true,
  internet: true,
  network: true,
  joined: true,
  managed: true,
  previews: true,
};
const demo = (id: string, more: Partial<Connection> = {}): Connection =>
  connection({ demo: id, displayName: `${names.get(id)} (demo)`, state: 'live', ...more });

describe('ready-made demos', () => {
  it.each(RECIPES.map((r) => [r.name, r] as const))('%s names only systems and tools that exist', (_, recipe) => {
    const keys = recipe.parts.map(partKey);
    expect(new Set(keys).size).toBe(keys.length);
    const known = new Set([...names.keys(), ...EXAMPLES.map((e) => e.id)]);
    for (const { system } of recipe.parts) expect(known).toContain(system);
    const systems = new Set(recipe.parts.map((p) => p.system));
    for (const { uses } of recipe.asks) for (const id of uses) expect(systems).toContain(id);
    // It fits into a workspace, and each plugin into what Microsoft 365 allows.
    WorkspaceInput.parse({ name: recipe.name, about: recipe.about, asks: recipe.asks });
    for (const plugin of recipe.plugins) {
      PluginInput.parse(plugin);
      for (const key of [...plugin.needs, ...plugin.likes]) expect(keys).toContain(key);
      for (const { body } of plugin.skills) {
        for (const [, key] of body.matchAll(/\{([^}]*)\}/g)) expect(keys).toContain(key);
      }
    }
  });

  it('tell Copilot to use tools that their systems really have', () => {
    for (const recipe of RECIPES.filter((r) => !r.each)) {
      const systems = demos.filter((d) => recipe.parts.some((p) => p.system === d.id));
      const words = new Set(
        systems.flatMap((d) => d.tools.flatMap((t) => [t.name, ...Object.keys(t.inputSchema?.properties ?? {})])),
      );
      const named = recipe.plugins.flatMap((p) => p.skills.flatMap((s) => [...s.body.matchAll(/`(\w+)`/g)]));
      expect(named.length).toBeGreaterThan(3);
      for (const [, word] of named) expect([recipe.name, words.has(word!), word]).toEqual([recipe.name, true, word]);
    }
  });
});

describe('what a workspace finds, and what it has to make', () => {
  const sap: Part = { system: 's4hana', path: 'registered', inside: true };
  const [open, closed] = [
    { url: 'https://demo.contoso.com/s4hana/mcp', reachable: 'internet' as const },
    { url: 'https://demo.internal.contoso.com/s4hana/mcp', reachable: 'private' as const },
  ];
  const at = (system: typeof open | typeof closed) => ({ ...connection().system, ...system });

  it('takes a system on any path, unless the path is the point', () => {
    const direct = demo('s4hana', { path: 'direct', gateway: null, system: at(open) });
    expect(haveOf(sap, [direct])?.path).toBe('direct');
    expect(haveOf({ ...sap, exact: true }, [direct])).toBeNull();
    const inside = demo('s4hana', { path: 'registered', system: at(closed) });
    expect(haveOf(sap, [direct, inside])).toBe(inside);
    // Agent 365 may know the gateway or not. It is the same way to the system.
    expect(haveOf({ ...sap, exact: true }, [{ ...inside, path: 'gateway' }])).not.toBeNull();
    expect(haveOf(sap, [{ ...inside, state: 'retired' }])).toBeNull();
    // One that works is worth more than one on the right path that doesn't.
    expect(haveOf(sap, [{ ...inside, state: 'draft' }, direct])?.path).toBe('direct');
  });

  it("takes another way when this one isn't possible here, and says why when none is", () => {
    const plan = (part: Part, shared: Partial<Shared>) =>
      planOf([part], { connections: [], shared: { ...all, ...shared }, names })[0]!;
    expect(plan(sap, {})).toMatchObject({ name: 'SAP S/4HANA', path: 'registered', inside: true, why: '' });
    expect(plan(sap, { network: false })).toMatchObject({ path: 'registered', inside: false, why: '' });
    expect(plan(sap, { network: false, gateway: null })).toMatchObject({ path: 'direct', why: '' });
    expect(plan({ ...sap, exact: true }, { network: false }).why).toMatch(/Setup can add/);
    expect(plan(sap, { network: false, internet: false }).why).toMatch(/Setup can add/);
  });

  it('knows what each way needs', () => {
    const way = (part: Omit<Part, 'system'>, shared: Partial<Shared>, system = 'workday') =>
      whyNot({ system, ...part }, { ...all, ...shared }) === '';
    expect(way({ path: 'extended' }, { joined: false })).toBe(false);
    expect(way({ path: 'managed' }, { previews: false })).toBe(false);
    expect(way({ path: 'managed' }, { managed: false })).toBe(false);
    expect(way({ path: 'registered' }, { previews: false })).toBe(true);
    expect(way({ path: 'gateway', apim: true }, { apim: false })).toBe(false);
    // The second path needs no AI Gateway, and the instance of the setup reaches nothing private.
    expect(way({ path: 'gateway', apim: true }, { gateway: null })).toBe(true);
    expect(way({ path: 'gateway', apim: true, inside: true }, {})).toBe(false);
    // Microsoft's own systems need no demo systems, and can't be private.
    expect(way({ path: 'direct' }, { internet: false, network: false }, 'learn')).toBe(true);
    expect(way({ path: 'extended' }, {}, 'learn')).toBe(false);
    expect(waysTo('workday', { ...all, joined: false }).map((p) => [p.path, p.inside ?? false])).toEqual([
      ['direct', false],
      ['gateway', false],
      ['registered', false],
      ['registered', true],
      ['managed', false],
    ]);
  });

  it('recognizes the examples by their address, wherever setup put them', () => {
    expect(exampleAt('https://ca-contoso-hr-and-crm.happy-1.eastus2.azurecontainerapps.io/mcp')).toBe('contoso');
    expect(exampleAt('https://ca-contoso-hr-and-crm-private.internal.happy-1.azurecontainerapps.io/mcp')).toBe(
      'contoso',
    );
    expect(exampleAt('https://learn.microsoft.com/api/mcp')).toBe('learn');
    expect(exampleAt('https://cases.contoso.com/mcp')).toBe('');
    expect(systemOf(demo('workday'))).toBe('workday');
  });

  it('uses only an API Management instance that setup made', () => {
    const id = (group: string, kind: string) =>
      `/subscriptions/1/resourceGroups/${group}/providers/Microsoft.ApiManagement/${kind}`;
    const settings = {
      defaultGatewayId: id('studio', 'aigateways/a'),
      extended: false,
      managed: true,
      demos: { public: true, private: false },
    };
    const gateway = (at: string, kind: string) => ({
      id: at,
      kind,
      hostname: 'x.example',
      governable: true,
      registered: false,
    });
    const ai = gateway(settings.defaultGatewayId, 'ai-gateway');
    // Agent 365 takes in neither of them. That is what makes the first one good for the second path.
    const own = { ...gateway(id('STUDIO', 'service/b'), 'api-management'), governable: false };
    const other = gateway(id('billing', 'service/c'), 'api-management');
    const rules = { releasedOnly: false };
    expect(sharedOf(settings, [ai, other], rules)).toMatchObject({ gateway: { registered: false }, apim: false });
    expect(sharedOf(settings, [ai, own], rules).apim).toBe(true);
    expect(sharedOf(settings, [], rules).gateway).toBeNull();
  });
});

it('starts the list with the demo that shows every path', () => {
  const standard = recipeOf('standard')!;
  expect(RECIPES[0]).toBe(standard);
  expect(new Set(standard.parts.map((p) => p.path))).toEqual(new Set(PATHS));
});
