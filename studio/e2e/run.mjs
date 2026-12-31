// Walks every screen at common window sizes in a real browser. Fails if anything scrolls, is cut off, overlaps the
// window edge, logs an error or breaks an accessibility rule.
// Usage: node e2e/run.mjs [--shots <folder>] [--only <name>,<name>] [--size 1280x640] [--between] [--port 8892]
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AxeBuilder } from '@axe-core/playwright';
import { chromium } from 'playwright-core';
import { serve } from '../apps/setup/src/server.ts';
import {
  connectorKeys,
  exampleOf,
  leftoversOf,
  OPTIONS,
  RECIPES,
  ROLES,
  securityHash,
  SIGN_IN_WAYS,
  takeDown,
  WISHES,
} from '../packages/core/src/index.ts';
import { SETUP_VIEWS } from './setup-views.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argument = (name) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : '';
};
const shots = argument('shots');
const only = argument('only').split(',');
/** Tests one window size, such as 1280x640. It may be one that isn't in the list below. */
const size = argument('size');
/** Each window size has a Studio of its own, from this port on. A second run at the same time needs other ones. */
const firstPort = Number(argument('port') || 8792);
const MAIN = '40000000-0000-4000-8000-000000000001';
/** A REST API that needs no sign-in. */
const PRICES = '40000000-0000-4000-8000-000000000003';
const PRIVATE = '40000000-0000-4000-8000-000000000007';
/** Reached from Cowork's own environment, which is joined to the network. */
const JOINED = '40000000-0000-4000-8000-000000000009';
/** Behind a gateway of another vendor. */
const OTHER = '40000000-0000-4000-8000-000000000010';
/** Registered in Agent 365, where an administrator approved it. */
const KNOWN = '40000000-0000-4000-8000-000000000011';
/** On API Management, which Agent 365 doesn't know. */
const SECOND = '40000000-0000-4000-8000-000000000012';
/** The ready-made server of a connector. */
const WORKDAYS = '40000000-0000-4000-8000-000000000014';
/** A server that Agent 365 built from several systems. */
const VISIT = '40000000-0000-4000-8000-000000000015';
/** Registered in Agent 365, and only reachable inside the network. */
const SAFETY = '40000000-0000-4000-8000-000000000016';
const IN_AGENT_365 = encodeURIComponent(
  'https://agent365.svc.cloud.microsoft/agents/servers/ext_travel/tenants/90000000-0000-4000-8000-000000000001',
);
const PLUGIN = '50000000-0000-4000-8000-000000000001';
/** A workspace that the sample data comes with. */
const WORKSPACE = '75000000-0000-4000-8000-000000000001';
/** Longer than any name that setup gives an example. The main connection takes it, so every screen has to find room. */
const LONG_NAME = 'Contoso HR and CRM (through the gateway)';

/** Window sizes inside the browser: a small laptop, a common laptop, 125% scaling, and a full HD monitor. */
const SIZES = [
  [1280, 640],
  [1366, 660],
  [1440, 780],
  [1536, 730],
  [1920, 950],
  // A panel beside other work.
  [629, 1259],
];

/** Tests the windows in between instead, which people get when they drag one. */
const between = process.argv.includes('--between');
const BETWEEN = [
  ...Array.from({ length: 24 }, (_, i) => 1100 + i * 37).flatMap((w) => [660, 860, 1105].map((h) => [w, h])),
  // Half of a monitor, and a panel beside other work
  ...Array.from({ length: 8 }, (_, i) => 620 + i * 66).flatMap((w) => [720, 900, 1080, 1260].map((h) => [w, h])),
];

const click = (name) => (page) => page.getByRole('button', { name, exact: false }).first().click();
/** Goes on from a system that was picked from the list, the way a newcomer would. */
const goOn =
  (steps, sensitive, then = async () => undefined) =>
  async (page) => {
    await page.locator('.finding', { hasText: 'made for Copilot' }).waitFor();
    if (await page.getByLabel('Address of the OpenAPI file').count()) throw new Error('It still asks for an address.');
    if (sensitive) await page.getByRole('radio', { name: sensitive, exact: true }).click();
    for (let i = 0; i < steps; i++) await page.getByRole('button', { name: 'Continue' }).click();
    await page.locator('.steps [aria-current="step"]', { hasText: String(steps + 1) }).waitFor();
    await then(page);
  };
/** Goes on with an MCP server from the list, which wants a sign-in before it lists its tools. */
const onServer =
  (steps, then = async () => undefined) =>
  async (page) => {
    await page.locator('.finding', { hasText: 'needs a sign-in' }).waitFor();
    await page.getByRole('radio', { name: 'General', exact: true }).click();
    for (let i = 0; i < steps; i++) await click('Continue')(page);
    await then(page);
  };
const fromConnectors = (page) => page.getByRole('radio', { name: 'Connectors' }).click();
/** Chooses what a new server may do with the connector that somebody picked. */
const chooseActions = async (page) => {
  const dialog = page.getByRole('dialog');
  for (const name of [/Get records/, /Create record/]) await dialog.getByRole('checkbox', { name }).click();
  await dialog.getByRole('button', { name: 'Use 2 actions' }).click();
  await page.getByText('2 tools chosen').waitFor();
};
/** Has Agent 365 build it, and goes on from there. */
const buildServer = (steps) => async (page) => {
  await chooseActions(page);
  await page.getByRole('radio', { name: 'General', exact: true }).click();
  await click('Build it')(page);
  await page.getByText('Agent 365 built it').first().waitFor({ timeout: 25_000 });
  for (let i = 0; i < steps; i++) await click('Continue')(page);
};
const stopAt = (n) => (page) => page.getByRole('button', { name: `Stop ${n}:` }).click();
/** Creates a demo from nothing: by somebody who may approve it alone, or who has to ask. */
const createDemo = (alone, words) => async (page) => {
  if (!alone) {
    await page.route('**/api/me', async (route) => {
      const me = await (await route.fetch()).json();
      await route.fulfill({ json: { ...me, rights: ['view', 'build'] } });
    });
  }
  await page.evaluate(async () => {
    const send = async (method, path, body) => {
      const headers = body ? { 'content-type': 'application/json' } : {};
      const r = await fetch(`/api${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
      return r.json().catch(() => null);
    };
    const made = (await send('GET', '/connections')).filter((c) => c.demo === 'shopify').map((c) => c.id);
    for (const p of await send('GET', '/plugins')) {
      if (p.connections.some((id) => made.includes(id))) await send('DELETE', `/plugins/${p.id}`);
    }
    for (const id of made) {
      await send('POST', `/connections/${id}/retire`);
      await send('DELETE', `/connections/${id}`);
    }
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Create it' }).click();
  await page.getByText(words).waitFor();
  await page.unroute('**/api/me');
};
/** One person may do everything, as in most demos. */
const withEveryRight = async (page) => {
  await page.route('**/api/me', async (route) => {
    const me = await (await route.fetch()).json();
    await route.fulfill({ json: { ...me, rights: ['view', 'build', 'approve', 'admin'] } });
  });
  await page.route('**/api/rules', async (route) => {
    const rules = await (await route.fetch()).json();
    await route.fulfill({ json: { ...rules, separateApprover: false } });
  });
};
/** Each ready-made demo as a workspace, and one that uses all the room that the Studio allows. */
const STORIES = [
  ...RECIPES,
  {
    id: '',
    name: 'Month end in finance, with both ledgers.',
    about: 'What people in finance ask in the last week of a month. '.repeat(5).slice(0, 239).trim() + '.',
    parts: RECIPES[0].parts,
    asks: Array.from({ length: 8 }, () => ({
      text: 'Which invoices are still open, who has to approve them, and what happens if nobody does before Friday? '
        .repeat(3)
        .slice(0, 299)
        .trim(),
      uses: ['s4hana', 'workday', 'servicenow', 'salesforce', 'monday'],
    })),
  },
].map((r, i) => ({ ...r, workspace: `76000000-0000-4000-8000-0000000000${String(i + 1).padStart(2, '0')}` }));
/** Makes the Studio believe that all of these exist, and as many more as wanted. */
const withStories =
  (more = 0) =>
  async (page) => {
    await page.route('**/api/overview', async (route) => {
      const { origin } = new URL(route.request().url());
      const overview = await (await route.fetch()).json();
      const demos = await (await page.request.get(`${origin}/api/demos`)).json();
      const called = (id) => exampleOf(id)?.name ?? demos.find((d) => d.id === id)?.product ?? id;
      const [first] = overview.workspaces;
      const own = STORIES.at(-1);
      const all = [
        ...STORIES,
        ...Array.from({ length: more }, (_, i) => ({
          ...own,
          workspace: own.workspace.replace(/..$/, String(50 + i)),
        })),
      ];
      const workspaces = all.map(({ workspace, id, name, about, parts, asks }) => ({
        ...first,
        id: workspace,
        name,
        about,
        recipe: id,
        asks: asks.map(({ text, uses }) => ({ text, uses: uses.map(called) })),
        connections: overview.connections.slice(0, parts.length).map((c) => c.id),
      }));
      await route.fulfill({ json: { ...overview, workspaces } });
    });
  };
/** As if nobody had given WIQD a sign-in yet, or as if it had ended. */
const withoutWiqd =
  (until = '') =>
  async (page) => {
    await page.route('**/api/overview', async (route) => {
      const overview = await (await route.fetch()).json();
      const deployment = { ...overview.deployment, ready: false, account: '', by: '', at: '', until };
      await route.fulfill({ json: { ...overview, deployment } });
    });
  };
/** As if setup hadn't joined the network to Cowork's environment, because this PC has no module from Microsoft. */
const withoutModule = async (page) => {
  await page.route('**/api/settings', async (route) => {
    const settings = await (await route.fetch()).json();
    await route.fulfill({ json: { ...settings, extended: false } });
  });
};
/** Lets every answer come from a newer version, as after an update. */
const afterUpdate = async (page) => {
  await page.evaluate(() => {
    sessionStorage.removeItem('renewed');
    window.before = true;
  });
  await page.route('**/api/**', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), 'x-studio-version': 'next' } });
  });
};
const loadedAgain = (page) => page.waitForFunction(() => !window.before);
/** Lets a search of the audit log take its time, as Purview does, until `endSearch`. */
const slowSearch = (page) =>
  page.route('**/api/audit/*', (route) => route.fulfill({ json: { state: 'running', records: [], next: '' } }));
const endSearch = (page) => page.unroute('**/api/audit/*');
const SEARCHING = { name: 'Searching Purview' };
const leaveSearch = async (page) => {
  await page.getByRole('button', { name: 'Searching Purview' }).first().waitFor();
  await page.getByRole('link', { name: 'Plugins', exact: true }).click();
  await page.getByRole('img', SEARCHING).waitFor();
};
/** A Studio in which nobody has done anything yet. */
const withNothing = async (page) => {
  await page.route('**/api/overview', async (route) => {
    const overview = await (await route.fetch()).json();
    await route.fulfill({ json: { ...overview, connections: [], plugins: [], workspaces: [] } });
  });
};
/** A workspace that somebody has just made, without a system in it. */
const withEmptyWorkspace = async (page) => {
  await page.route('**/api/overview', async (route) => {
    const overview = await (await route.fetch()).json();
    const workspaces = overview.workspaces.map((w) => ({ ...w, connections: [], plugins: [], asks: [] }));
    await route.fulfill({ json: { ...overview, workspaces } });
  });
};
/** Somebody's own workspace with a demo and a plugin, but no questions yet. No other one has so many buttons in a row. */
const withMostButtons = async (page) => {
  await page.route('**/api/overview', async (route) => {
    const overview = await (await route.fetch()).json();
    const connections = overview.connections.map((c) => (c.id === MAIN ? { ...c, demo: 'concur' } : c));
    const { id } = overview.plugins.find((p) => p.state === 'deployed');
    const own = { name: 'Test', about: '', asks: [], connections: [MAIN], plugins: [id] };
    const workspaces = overview.workspaces.map((w) => ({ ...w, ...own }));
    await route.fulfill({ json: { ...overview, connections, workspaces } });
  });
};
/** The tile of a workspace on Home, whether it's there already or ready-made. */
const tile = (page, name) => page.locator('.space', { hasText: name });
/** Types into the search on Home, and waits for a result, or for what it says. */
const findSystem = (text, result) => async (page) => {
  await page.getByLabel('Find a system').fill(text);
  const list = page.getByRole('list', { name: 'Search results' });
  await (result instanceof RegExp ? list.getByRole('button', { name: result }) : list.getByText(result))
    .first()
    .waitFor();
  // The public registry answers a little later.
  await page.locator('.connect-box .spin').waitFor({ state: 'detached' });
};
const addSystem = (text, result) => async (page) => {
  await findSystem(text, result)(page);
  await page.getByRole('list', { name: 'Search results' }).getByRole('button', { name: result }).first().click();
  await page.getByRole('dialog').getByText('Goes into').waitFor();
};
/** The Studio's API, for what a screen needs beforehand. */
const clientOf = (page) => ({
  call: async (method, path, data) => {
    const answer = await page.request.fetch(new URL(`/api${path}`, page.url()).href, { method, data });
    if (!answer.ok()) throw new Error(await answer.text());
    return answer.status() === 204 ? undefined : answer.json();
  },
  pause: (ms) => page.waitForTimeout(ms),
});
/** Starts a ready-made demo, and stops half way because the next screen loads the page again. */
const beginDemo = async (page) => {
  const client = clientOf(page);
  const overview = await client.call('GET', '/overview');
  const old = overview.workspaces.find((w) => w.recipe === 'customer-call');
  if (old) await takeDown(client, old, leftoversOf(old, overview));
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Create it' }).click();
  await page.locator('.tasks .done').first().waitFor();
};
/** Carries on with it until everything is there. */
const finishDemo = async (page) => {
  await page.getByRole('button', { name: /^(Add what is missing|Create it)$/ }).click();
  await page.getByText('is ready').first().waitFor({ timeout: 90_000 });
};
/** Opens the list of further actions for one workspace, and picks one of them. */
const onWorkspace = (name, action) => async (page) => {
  await page.getByRole('button', { name: `More for ${name}` }).click();
  if (action) await page.getByRole('button', { name: action }).click();
};
/** Fills in a workspace of somebody's own, with a system that is there and one that isn't. */
const ownWorkspace = async (page) => {
  await click('New workspace')(page);
  await page.getByLabel('Name', { exact: true }).fill('Month end in finance');
  await page.getByLabel('What it shows').fill('What people in finance ask in the last week of a month.');
  await page.getByLabel('What to ask Copilot').fill('What is waiting for my approval?\nWhy is this order late?');
  for (const system of ['Expenses', 'NetSuite']) {
    await page.getByLabel('Find one').fill(system);
    await page.getByRole('checkbox', { name: system }).click();
  }
  await page.getByLabel('Find one').fill('');
};
/** Picks something that waits for a decision, on whichever page of the list it is. */
const decideAbout = (name) => async (p) => {
  const item = p.locator('.decide-list').getByRole('button', { name });
  await p.locator('.decide-list .item').first().waitFor();
  while (!(await item.count())) await p.locator('.decide-list').getByRole('button', { name: 'Next page' }).click();
  await item.first().click();
};
/** Opens what there is to say about one thing, from the topic of the Guide that has it. */
const openProof = (id) => async (p) => {
  const role = ROLES.find((r) => r.asks.some((a) => a.proof === id));
  const at = role.asks.findIndex((a) => a.proof === id);
  await p.goto(new URL(`/guide?topic=questions&role=${role.id}`, p.url()).href, { waitUntil: 'networkidle' });
  await p.locator('.room-asks').getByRole('button', { name: 'Show it' }).nth(at).click();
  await p.getByText('You can say it like this').waitFor();
};
/** The first plugin with these connections and no others, so that the map shows the route to the first of them. */
const withRoute =
  (...ids) =>
  async (page) => {
    await page.route('**/api/overview', async (route) => {
      const overview = await (await route.fetch()).json();
      const [first] = overview.plugins;
      const connections = overview.connections.map((c) =>
        ids.includes(c.id) && c.state !== 'live' ? { ...c, state: 'live' } : c,
      );
      await route.fulfill({
        json: { ...overview, connections, plugins: [{ ...first, connections: ids }], workspaces: [] },
      });
    });
  };
/** One connection for each kind of route. */
const ROUTES = {
  gateway: MAIN,
  private: PRIVATE,
  direct: '40000000-0000-4000-8000-000000000002',
  rest: PRICES,
  managed: '40000000-0000-4000-8000-000000000005',
  joined: JOINED,
  other: OTHER,
  known: KNOWN,
  second: SECOND,
  ready: WORKDAYS,
  visit: VISIT,
  safety: SAFETY,
};
const CASES_ASKED = '/show?with=Employee+desk&q=Which+of+my+cases+are+still+open%3F';

/** Asks the made-up Copilot what is in the box, and waits for what this question shows. */
const askCopilot = (until) => async (p) => {
  await click('Ask Copilot')(p);
  await p.locator('.stop-panel').getByText(until).first().waitFor();
};

/** As somebody who never connected their account to a plugin. The made-up Copilot knows everybody otherwise. */
const unconnected = async (p) => {
  const { call } = clientOf(p);
  const { plugins, connections } = await p.evaluate(() => fetch('/api/overview').then((r) => r.json()));
  const doors = plugins.flatMap(({ id, connections: own }) =>
    connectorKeys(own.map((c) => connections.find((x) => x.id === c))).map((key) => [
      `${id}/${key}`,
      { open: false, at: 0 },
    ]),
  );
  const known = { [(await call('GET', '/me')).id]: { doors: Object.fromEntries(doors), asked: {} } };
  await p.evaluate((text) => localStorage.setItem('studio.known', text), JSON.stringify(known));
  await p.reload({ waitUntil: 'networkidle' });
};
/** Other screens add more plugins, and each one takes its time to answer. */
const onlyFirstPlugin = (page) =>
  page.route('**/api/overview', async (route) => {
    const overview = await (await route.fetch()).json();
    await route.fulfill({ json: { ...overview, plugins: overview.plugins.slice(0, 1) } });
  });

/** As many plugins as the standard demo has. The first one has a connection on every path. */
const withPlugins = async (page) => {
  await page.route('**/api/overview', async (route) => {
    const overview = await (await route.fetch()).json();
    const [first] = overview.plugins;
    const live = overview.connections.filter((c) => c.state === 'live');
    const names = ['Contoso Connection Lab (every path)', 'SAP SuccessFactors (demo, APIM)'];
    const plugins = Array.from({ length: 14 }, (_, i) => ({
      ...first,
      id: `51000000-0000-4000-8000-0000000000${String(i + 10)}`,
      name: names[i] ?? `Employee desk ${i}`,
      connections: i ? [live[i % live.length].id] : live.slice(0, 9).map((c) => c.id),
    }));
    await route.fulfill({ json: { ...overview, plugins, workspaces: [] } });
  });
};

/** As if a system of this plugin were registered in Agent 365, and no administrator had approved it yet. */
const withWaiting = async (page) => {
  /** It is as approved as it was before. */
  const agreed = (c) => {
    const hash = securityHash(c);
    return { ...c, approval: { ...c.approval, hash }, deployed: { ...c.deployed, hash } };
  };
  const change = (list) =>
    list.map((c) =>
      c.id === KNOWN
        ? agreed({
            ...c,
            displayName: 'Oracle NetSuite (demo, private, registered)',
            system: {
              ...c.system,
              url: c.system.url.replace('ext_expenses', 'ext_netsuite_417'),
              builtFrom: [
                { id: 'netsuite', kind: 'mcp', name: 'NetSuite', ref: 'https://demo.contoso.com/x', accounts: [] },
              ],
            },
            lastScan: { at: c.updatedAt, via: 'server', added: [], removed: [], changed: [] },
          })
        : c,
    );
  await page.route('**/api/overview', async (route) => {
    const o = await (await route.fetch()).json();
    const plugins = o.plugins.map((p, i) => (i ? p : { ...p, connections: [KNOWN] }));
    await route.fulfill({ json: { ...o, plugins, connections: change(o.connections) } });
  });
  await page.route('**/api/connections', async (route) => {
    await route.fulfill({ json: change(await (await route.fetch()).json()) });
  });
  await page.route(`**/api/connections/${KNOWN}`, async (route) => {
    await route.fulfill({ json: change([await (await route.fetch()).json()])[0] });
  });
  await page.route(`**/api/plugins/${PLUGIN}`, async (route) => {
    await route.fulfill({ json: { ...(await (await route.fetch()).json()), connections: [KNOWN] } });
  });
};

/** Has the made-up Copilot answer all questions of a plugin, and one that somebody adds. */
const askThemAll = async (p) => {
  await p.getByLabel('Another question').fill('Which deals does Fourth Coffee have?');
  await click('Add')(p);
  await p
    .locator('.question-list')
    .getByRole('button', { name: /^Ask (all|it)/ })
    .click();
  await p.getByText(/answers came through this plugin/).waitFor();
  await p.waitForFunction(() => !document.querySelector('.question .spin'));
};

const SCREENS = [
  { name: 'home', path: '/' },
  { name: 'about', path: '/', act: click('About this app') },
  { name: 'home-parts', path: '/', act: click('One plugin works in all four') },
  { name: 'home-empty', path: '/', before: withNothing, act: (p) => tile(p, 'Standard demo').waitFor() },
  { name: 'home-many', path: '/', before: withStories(9), act: (p) => tile(p, 'Standard demo').waitFor() },
  // Finding a system: in every list, by a typo, only in the public registry, and an address, which isn't a name.
  { name: 'home-find', path: '/', act: findSystem('sales', /^Salesforce/) },
  { name: 'home-find-many', path: '/', act: findSystem('sap', 'See all') },
  { name: 'home-find-guess', path: '/', act: findSystem('workdya', /^Workday/) },
  { name: 'home-find-registry', path: '/', act: findSystem('northwind', /^Northwind Stock/) },
  { name: 'home-find-none', path: '/', act: findSystem('zzzzzz', "We don't know a system") },
  { name: 'home-find-address', path: '/', act: findSystem('https://mcp.contoso.com/mcp', 'That is an address') },
  // Every way to it, and the workspace that it goes into.
  { name: 'add-ways', path: '/', act: addSystem('servicenow', /^ServiceNow/) },
  { name: 'add-connected', path: '/', act: addSystem('contoso', /^Contoso HR and CRM/) },
  { name: 'add-later', path: '/', act: addSystem('bigcommerce', /^BigCommerce/) },
  {
    name: 'add-new-workspace',
    path: '/',
    act: async (p) => (
      await addSystem('jira', /^Jira/)(p),
      await p.getByLabel('Workspace', { exact: true }).selectOption({ label: 'A new workspace' }),
      await p.getByLabel('Name of the new workspace').waitFor()
    ),
  },
  {
    name: 'add-asks',
    path: '/',
    act: async (p) => (
      await addSystem('snowflake', /^Snowflake/)(p),
      await p.locator('.way-to').first().getByRole('button', { name: 'Connect' }).click(),
      await p.getByText('Your address for Snowflake').waitFor()
    ),
  },
  {
    name: 'add-done',
    path: '/',
    act: async (p) => (
      await addSystem('contoso', /^Contoso HR and CRM/)(p),
      await p.getByLabel('Workspace', { exact: true }).selectOption({ label: 'Employee services' }),
      await p.getByRole('button', { name: 'Add', exact: true }).first().click(),
      await p.getByRole('button', { name: 'Open “Employee services”' }).waitFor()
    ),
  },
  // "Connect a system" begins with a search on every page. Having an address is the exception.
  {
    name: 'connect-find',
    path: '/connections?connect',
    act: (p) => p.getByText('Some that many people know').waitFor(),
  },
  {
    name: 'connect-find-picked',
    path: '/gateways',
    act: async (p) => (
      await click('Add a system')(p),
      await p.getByLabel('Find a system').fill('workday'),
      await p
        .getByRole('dialog')
        .getByRole('button', { name: /^Workday/ })
        .first()
        .click(),
      await p.getByRole('dialog').getByText('Goes into').waitFor()
    ),
  },
  { name: 'story-add', path: `/?workspace=${WORKSPACE}`, act: click('Add a system') },
  // From a workspace back to all of them, and with the keyboard through what the search found.
  {
    name: 'story-back',
    path: `/?workspace=${WORKSPACE}`,
    act: async (p) => (
      await click('All workspaces')(p),
      await findSystem('sap', 'See all')(p),
      await p.keyboard.press('ArrowDown'),
      await p.keyboard.press('ArrowDown'),
      await p.keyboard.press('Enter'),
      await p.getByRole('dialog').getByText('Goes into').waitFor()
    ),
  },
  {
    name: 'story-add-found',
    path: `/?workspace=${WORKSPACE}`,
    act: async (p) => (
      await click('Add a system')(p),
      await p.getByRole('dialog').getByLabel('Find a system').fill('service'),
      await p
        .getByRole('dialog')
        .getByRole('button', { name: /^ServiceNow/ })
        .waitFor()
    ),
  },
  {
    name: 'story-buttons',
    path: `/?workspace=${WORKSPACE}`,
    before: withMostButtons,
    act: (p) => p.getByRole('button', { name: 'Add questions' }).waitFor(),
  },
  {
    name: 'story-empty',
    path: `/?workspace=${WORKSPACE}`,
    before: withEmptyWorkspace,
    act: findSystem('hubspot', /^HubSpot/),
  },
  // Workspaces: each story, the list, what a ready-made one needs, and how it comes together.
  ...STORIES.map(({ id, workspace }) => ({
    name: `home-story-${id || 'long'}`,
    path: `/?workspace=${workspace}`,
    before: withStories(),
    act: (p) => p.getByRole('heading', { name: 'Ask Copilot' }).waitFor(),
  })),
  { name: 'home-story-own', path: `/?workspace=${WORKSPACE}` },
  { name: 'switcher', path: '/', act: click('Choose a workspace') },
  { name: 'switcher-many', path: '/workspaces', before: withStories(5), act: click('Choose a workspace') },
  { name: 'workspaces', path: '/workspaces' },
  { name: 'workspaces-ready', path: '/workspaces', act: (p) => p.getByRole('tab', { name: /^Ready-made/ }).click() },
  { name: 'workspaces-own', path: '/workspaces', act: (p) => p.getByRole('tab', { name: /^Your own/ }).click() },
  { name: 'workspaces-own-empty', path: '/workspaces?view=own', before: withNothing },
  { name: 'workspaces-many', path: '/workspaces', before: withStories(9) },
  { name: 'workspaces-empty', path: '/workspaces', before: withNothing },
  { name: 'workspaces-menu', path: '/workspaces', act: onWorkspace('Employee services') },
  ...RECIPES.map(({ id }) => ({
    name: `workspace-plan-${id}`,
    path: `/workspaces?create=${id}`,
    act: (p) => p.getByRole('dialog').getByRole('listitem').first().waitFor(),
  })),
  { name: 'workspace-begins', path: '/workspaces?create=customer-call', act: beginDemo },
  { name: 'workspace-ready', path: '/workspaces?create=customer-call', act: finishDemo, follows: true },
  {
    name: 'workspace-again',
    follows: true,
    path: '/workspaces',
    act: onWorkspace('Before the customer call', /Start the story/),
  },
  {
    name: 'workspace-remove',
    follows: true,
    path: '/workspaces',
    act: async (p) => (
      await onWorkspace('Before the customer call', 'Remove it')(p),
      await p.getByRole('switch', { name: 'Also remove what was made for it' }).click()
    ),
  },
  { name: 'workspace-new', path: '/workspaces', act: ownWorkspace },
  { name: 'workspace-new-link', path: '/workspaces?create=new', act: (p) => p.getByLabel('What it shows').waitFor() },
  {
    name: 'workspace-new-plan',
    path: '/workspaces',
    act: async (p) => (
      await ownWorkspace(p),
      await p.getByRole('button', { name: 'Next', exact: true }).click(),
      await p.getByText('You have it').waitFor()
    ),
  },
  { name: 'workspace-change', path: '/workspaces', act: onWorkspace('Employee services', 'Change it') },
  {
    name: 'workspace-change-plugins',
    path: '/workspaces',
    act: async (p) => (
      await onWorkspace('Employee services', 'Change it')(p),
      await p.getByRole('tab', { name: /Plugins/ }).click()
    ),
  },
  ...['systems', 'connections', 'plugins', 'show', 'guide'].map((page) => ({
    name: `within-${page}`,
    path: `/${page}?workspace=${WORKSPACE}`,
    act: (p) => p.locator('.switcher-button', { hasText: 'Employee services' }).waitFor(),
  })),
  // A page that was open during an update loads again by itself, but only once, and never over unsaved work.
  {
    name: 'update-noticed',
    path: '/',
    act: async (p) => {
      await afterUpdate(p);
      await p.getByRole('link', { name: 'Plugins', exact: true }).click();
      await loadedAgain(p);
      await p.locator('.app').waitFor();
      await p.evaluate(() => (window.before = true));
      await p.waitForTimeout(1200);
      if (!(await p.evaluate(() => window.before))) throw new Error('It loads again and again.');
    },
  },
  {
    name: 'update-waits',
    path: '/connect',
    act: async (p) => {
      await afterUpdate(p);
      await p.getByLabel('Address of the MCP server').fill('https://hr-crm.contoso.com/mcp');
      await p.getByRole('button', { name: 'Check', exact: true }).click();
      await p.getByText('needs a sign-in before').first().waitFor();
      await p.waitForTimeout(300);
      if (!(await p.evaluate(() => window.before))) throw new Error('It lost what somebody entered.');
      await p.getByRole('button', { name: 'Close' }).click();
      await loadedAgain(p);
      await p.locator('.app').waitFor();
    },
  },
  { name: 'home-over', path: '/', act: (p) => p.getByRole('link', { name: /Agent 365 Gateway, private/ }).hover() },
  { name: 'home-without-wiqd', path: '/', before: withoutWiqd() },
  // The Guide
  { name: 'guide', path: '/guide' },
  { name: 'guide-find-one', path: '/guide?want=private' },
  { name: 'guide-find-many', path: '/guide?want=api,nothing,record,checked,person,approved' },
  { name: 'guide-find-all', path: `/guide?want=${WISHES.map((w) => w.id).join(',')}` },
  {
    name: 'guide-find-other',
    path: '/guide?want=nothing,released',
    act: async (p) => (
      await p.locator('.wish-row').nth(3).click(),
      await p.getByRole('button', { name: 'We limit the number of calls' }).click()
    ),
  },
  ...OPTIONS.flatMap(({ id }) => [
    { name: `guide-option-${id}`, path: `/guide?topic=options&id=${id}` },
    { name: `guide-answers-${id}`, path: `/guide?topic=options&id=${id}&view=answers` },
  ]),
  { name: 'guide-beside', path: '/guide?topic=options&id=direct&view=beside' },
  {
    name: 'guide-beside-other',
    path: '/guide?topic=options&id=connected-mcp&view=beside',
    act: async (p) => (
      await p.getByLabel('The other way').selectOption('private-registered'),
      await p.locator('.beside-row').nth(4).click()
    ),
  },
  ...SIGN_IN_WAYS.map((w) => ({
    name: `guide-signin-${w.id}`,
    path: '/guide?topic=signin',
    act: (p) => p.getByRole('radio', { name: w.name }).click(),
  })),
  {
    name: 'guide-signin-asked',
    path: '/guide?topic=signin',
    act: async (p) => (
      await p.getByLabel('Address of a server').fill('hr-crm.contoso.com/mcp'),
      await p.getByRole('button', { name: 'Ask it' }).click(),
      await p.getByText('Can an app register itself?').waitFor()
    ),
  },
  // From a system on the list: the Studio asks that server right away.
  {
    name: 'guide-signin-listed',
    path: '/systems?q=calendly',
    act: async (p) => (
      await p.getByRole('link', { name: 'What that means' }).click(),
      await p.getByText('Does that app get a secret?').waitFor()
    ),
  },
  { name: 'guide-network', path: '/guide?topic=network' },
  {
    name: 'guide-network-both',
    path: '/guide?topic=network',
    act: async (p) => (
      await p.getByRole('checkbox', { name: 'Cowork' }).click(),
      await p.getByRole('radio', { name: 'Container Apps' }).click()
    ),
  },
  {
    name: 'guide-network-tag',
    path: '/guide?topic=network',
    act: (p) => p.getByRole('radio', { name: 'Service tag' }).click(),
  },
  { name: 'guide-privacy', path: '/guide?topic=privacy' },
  ...ROLES.map((r) => ({ name: `guide-questions-${r.id}`, path: `/guide?topic=questions&role=${r.id}` })),
  // Settings
  { name: 'settings', path: '/settings' },
  { name: 'settings-renew', path: '/settings', act: click('Give it a new one') },
  { name: 'settings-missing', path: '/settings', before: withoutWiqd() },
  { name: 'settings-rules', path: '/settings?view=rules' },
  { name: 'settings-history', path: '/settings?view=history' },
  { name: 'import', path: '/connect', act: click('Import a list') },
  { name: 'systems-mcp', path: '/systems' },
  { name: 'systems-mcp-later', path: '/systems?q=bigcommerce' },
  { name: 'systems-api', path: '/systems?view=api' },
  { name: 'systems-api-later', path: '/systems?view=api&q=salesforce' },
  { name: 'systems-blanks', path: '/systems?q=snowflake', act: click('Connect it') },
  { name: 'systems-blanks-api', path: '/systems?view=api&q=sap+data+center', act: click('Connect it') },
  { name: 'systems-blanks-contact', path: '/systems?view=api&q=edgar', act: click('Connect it') },
  { name: 'systems-none', path: '/systems?q=nothing-like-it', act: (p) => p.getByText('Nothing matches').waitFor() },
  { name: 'systems-guess', path: '/systems?q=saphana', act: (p) => p.getByText('Did you mean one of these').waitFor() },
  { name: 'systems-demos', path: '/systems?view=demos', act: (p) => p.getByText("What's in it").waitFor() },
  { name: 'connectors', path: '/systems?view=connectors' },
  { name: 'connectors-answer', path: '/systems?view=connectors', act: click('The whole answer') },
  { name: 'connectors-most', path: '/systems?view=connectors&q=sql+server' },
  { name: 'connectors-some', path: '/systems?view=connectors&how=compose&account=key' },
  { name: 'connectors-ready', path: '/systems?view=connectors&how=server&q=calculate' },
  { name: 'connectors-guess', path: '/systems?view=connectors&q=service+nwo' },
  { name: 'connectors-none', path: '/systems?view=connectors&q=nothing-like-it' },
  { name: 'demo-list', path: '/systems/monday', act: (p) => p.locator('.demo-row').first().waitFor() },
  {
    name: 'demo-board',
    path: '/systems/monday',
    act: async (p) => (await click('Customer onboarding')(p), await p.getByText('City Power').first().waitFor()),
  },
  {
    name: 'demo-record',
    path: '/systems/monday',
    act: async (p) => (await p.locator('.demo-open').first().click(), await p.locator('.demo-fact').first().waitFor()),
  },
  {
    name: 'demo-asked',
    path: '/systems/s4hana',
    act: async (p) => {
      // Another window size may have asked already.
      const again = p.getByRole('button', { name: 'Start again' });
      if (await again.count()) {
        await again.click();
        await p.locator('.dialog .foot').getByRole('button', { name: 'Start again' }).click();
      }
      await p
        .getByRole('button', { name: /Release the purchase order/ })
        .first()
        .click();
      await p.getByText('Released 4500001287').first().waitFor();
      await p.locator('.demo-row.touched').first().waitFor();
    },
  },
  {
    name: 'demo-answer',
    path: '/systems/s4hana',
    act: async (p) => (
      await p
        .getByRole('button', { name: /When can we ship the Desk Dock/ })
        .first()
        .click(),
      await p.locator('.answer-line').first().waitFor()
    ),
  },
  { name: 'demo-real', path: '/systems/workday', act: click('What is real?') },
  {
    name: 'demo-create-inside',
    path: '/systems/workday?create',
    act: async (p) => (
      await p.getByRole('radio', { name: /Agent 365 Gateway, private/ }).click(),
      await p.getByText('WIQD creates it').waitFor()
    ),
  },
  // Without its sign-in, WIQD can't deploy anything.
  { name: 'wiqd-plugin', path: `/plugins/${PLUGIN}?view=deploy`, before: withoutWiqd() },
  { name: 'wiqd-plan', path: '/workspaces?create=standard', before: withoutWiqd('2026-10-01T00:00:00.000Z') },
  { name: 'wiqd-shared', path: '/workspaces', before: withoutWiqd() },
  // Another gateway, and an administrator's approval, on the way to the same system.
  {
    name: 'demo-create-second',
    path: '/systems/workday?create',
    act: async (p) => (
      await p.getByRole('radio', { name: /Your API gateway Azure/ }).click(),
      await p.getByLabel('How', { exact: true }).selectOption({ label: 'Kong' })
    ),
  },
  {
    name: 'demo-create-registered',
    path: '/systems/workday?create',
    act: async (p) => (
      await p.getByRole('radio', { name: /Agent 365 Gateway For/ }).click(),
      await p.getByLabel('How', { exact: true }).selectOption({ label: 'Registered in Agent 365' }),
      await p.getByText('After that, an administrator approves it').waitFor()
    ),
  },
  { name: 'demo-create', path: '/systems/workday?create', act: (p) => p.getByText('How should Copilot').waitFor() },
  {
    name: 'demo-ready',
    path: '/systems/shopify?create',
    act: createDemo(true, 'Shopify is ready'),
  },
  // Leaves a second connection waiting, so the approval page has a list to show.
  {
    name: 'demo-sent',
    path: '/systems/shopify?create',
    act: createDemo(false, 'Shopify waits for approval'),
  },
  { name: 'connect-1-empty', path: '/connect' },
  { name: 'connect-1-empty-api', path: '/connect?kind=api' },
  // Systems from the list: without a sign-in, with a key, with an app, and with Microsoft Entra.
  {
    name: 'connect-list-open',
    path: '/systems?view=api&q=treasury',
    act: async (p) => (await click('Connect it')(p), await goOn(0)(p)),
  },
  { name: 'connect-list-open-review', path: '/connect?kind=api&system=us-treasury-fiscal-data', act: goOn(4) },
  { name: 'connect-list-key', path: '/connect?kind=api&system=jira-cloud&in-site=contoso', act: goOn(0) },
  {
    name: 'connect-list-key-other',
    path: '/connect?kind=api&system=box&in-enterpriseId=1',
    act: goOn(0, '', click('Need other tools')),
  },
  { name: 'connect-list-key-path', path: '/connect?kind=api&system=airtable', act: goOn(1, 'Confidential') },
  {
    name: 'connect-list-key-access',
    path: '/connect?kind=api&system=ukg-pro&in-hostname=service5.ultipro.com',
    act: goOn(2, 'Highly confidential'),
  },
  {
    name: 'connect-list-app-access',
    path: '/connect?kind=api&system=sage-intacct&in-user=api&in-company=contoso',
    act: goOn(2, 'Confidential'),
  },
  {
    name: 'connect-list-entra-access',
    path: '/connect?kind=api&system=microsoft-graph',
    act: goOn(2, 'Confidential'),
  },
  { name: 'connect-list-tools', path: '/connect?kind=api&system=github', act: goOn(3, 'General') },
  // Most MCP servers list their tools only after a sign-in with the supplier.
  { name: 'connect-supplier', path: '/connect?system=notion', act: onServer(0) },
  {
    name: 'connect-supplier-away',
    path: '/connect?system=notion',
    act: onServer(0, async (p) => {
      // As if the person took their time on the supplier's page.
      await p.route('**/api/discover/visit', (route) =>
        route.fulfill({ json: { address: 'about:blank', state: 'x', clientId: 'x', clientSecret: '', verifier: '' } }),
      );
      await click('Sign in and read its tools')(p);
      await p.getByText('Use the other window').waitFor();
      await p.unroute('**/api/discover/visit');
    }),
  },
  {
    name: 'connect-supplier-back',
    path: '/connect?system=notion',
    act: onServer(0, async (p) => {
      await click('Sign in and read its tools')(p);
      await p.locator('.finding', { hasText: 'Found' }).waitFor();
    }),
  },
  { name: 'connect-supplier-tools', path: '/connect?system=notion', act: onServer(3) },
  {
    name: 'connect-supplier-review',
    path: '/connect?system=notion',
    act: onServer(4, (p) => p.getByText('Nobody knows its tools').waitFor()),
  },
  // Some suppliers want an app of the customer's own.
  {
    name: 'connect-supplier-app',
    path: '/connect?system=github',
    act: onServer(2, async (p) => {
      await p.getByLabel('Client ID').fill('contoso-app');
      await click('Continue')(p);
      await click('Sign in and read them')(p);
      await p.getByLabel('Return address').waitFor();
    }),
  },
  // The last step names what is missing, and leads to it.
  {
    name: 'connect-list-purpose',
    path: '/connect?kind=api&system=uk-bank-holidays',
    act: goOn(4, '', async (p) => {
      await p.getByRole('button', { name: /No business purpose/ }).click();
      await p.waitForFunction(() =>
        document.activeElement?.closest('.field')?.textContent.includes('Why people need it'),
      );
    }),
  },
  {
    name: 'connect-list-secret',
    path: '/connect?kind=api&system=jira-cloud&in-site=contoso',
    before: withEveryRight,
    act: async (p) => {
      await p.getByLabel('Why people need it').fill('Lets the team answer customers faster.');
      await goOn(4, 'Confidential')(p);
      await p.getByRole('button', { name: 'Approve and publish' }).click();
      await p.getByLabel('API token').waitFor();
    },
  },
  {
    name: 'connect-1-found',
    path: '/connect?url=https%3A%2F%2Fhr-crm.contoso.com%2Fmcp',
    act: (p) => p.getByText('needs a sign-in before').first().waitFor(),
  },
  {
    name: 'connect-1-missing',
    path: '/connect?url=https%3A%2F%2Fhr-crm.contoso.com%2Fmcp',
    act: async (p) => (
      await p.getByText('needs a sign-in before').first().waitFor(),
      await click('Continue')(p),
      await p.getByText('how sensitive its data is first').waitFor(),
      await p.getByRole('radio', { name: 'Confidential', exact: true }).click(),
      await click('Continue')(p),
      await p.getByRole('radiogroup', { name: 'Path' }).waitFor()
    ),
  },
  {
    name: 'connect-1-private',
    path: '/connect?url=https%3A%2F%2Fdesk.internal.contoso.com%2Fmcp',
    act: (p) => p.getByText("can't be found on the internet").first().waitFor(),
  },
  {
    name: 'connect-1-registered',
    path: `/connect?url=${IN_AGENT_365}`,
    act: (p) => p.getByText('Registered in Agent 365, with').first().waitFor(),
  },
  // A server that Agent 365 builds from connectors, and the ready-made one of a connector.
  { name: 'connect-server-empty', path: '/connect', act: fromConnectors },
  {
    name: 'connect-server-list',
    path: '/connect',
    act: async (p) => (
      await fromConnectors(p),
      await p.getByRole('button', { name: 'Connector', exact: true }).click(),
      await p.locator('.dialog-list .item').first().waitFor()
    ),
  },
  {
    name: 'connect-server-api',
    path: '/connect',
    act: async (p) => (
      await fromConnectors(p),
      await p.locator('.pieces').getByRole('button', { name: 'REST API' }).click(),
      await p.locator('.dialog-list .item').first().waitFor()
    ),
  },
  {
    name: 'connect-server-actions',
    path: '/connect?connector=salesforce&use=build',
    act: (p) => p.getByRole('dialog').getByRole('checkbox').first().waitFor(),
  },
  { name: 'connect-server-chosen', path: '/connect?connector=salesforce&use=build', act: chooseActions },
  { name: 'connect-server-built', path: '/connect?connector=salesforce&use=build', act: buildServer(0) },
  { name: 'connect-server-path', path: '/connect?connector=salesforce&use=build', act: buildServer(1) },
  { name: 'connect-server-access', path: '/connect?connector=salesforce&use=build', act: buildServer(2) },
  { name: 'connect-server-tools', path: '/connect?connector=salesforce&use=build', act: buildServer(3) },
  { name: 'connect-server-review', path: '/connect?connector=salesforce&use=build', act: buildServer(4) },
  { name: 'connect-server-made', path: '/connect?connector=calculateworkingday&use=server' },
  {
    name: 'connect-server-ready',
    path: '/connect?connector=calculateworkingday&use=server',
    act: async (p) => (
      await click('Make it ready')(p),
      await p.getByText('Agent 365 lets this Studio in').first().waitFor()
    ),
  },
  ...['path', 'access', 'tools', 'review'].flatMap((step) => [
    { name: `connect-visit-${step}`, path: `/connect?id=${VISIT}&step=${step}` },
    { name: `connect-ready-${step}`, path: `/connect?id=${WORKDAYS}&step=${step}` },
  ]),
  { name: 'connect-2-path', path: `/connect?id=${MAIN}&step=path` },
  { name: 'connect-2-path-other', path: `/connect?id=${OTHER}&step=path` },
  { name: 'connect-2-path-known', path: `/connect?id=${KNOWN}&step=path` },
  { name: 'connect-2-path-second', path: `/connect?id=${SECOND}&step=path` },
  { name: 'connect-2-path-public', path: '/connect?id=40000000-0000-4000-8000-000000000002&step=path' },
  { name: 'connect-2-path-private', path: `/connect?id=${PRIVATE}&step=path` },
  { name: 'connect-2-path-joined', path: `/connect?id=${JOINED}&step=path` },
  { name: 'connect-2-path-unjoined', path: `/connect?id=${JOINED}&step=path`, before: withoutModule },
  { name: 'connect-2-path-rest', path: '/connect?id=40000000-0000-4000-8000-000000000003&step=path' },
  { name: 'connect-3-access', path: `/connect?id=${MAIN}&step=access` },
  { name: 'connect-3-access-other', path: `/connect?id=${OTHER}&step=access` },
  { name: 'connect-3-access-known', path: `/connect?id=${KNOWN}&step=access` },
  { name: 'connect-4-tools', path: `/connect?id=${MAIN}&step=tools` },
  { name: 'connect-4-tools-other', path: `/connect?id=${OTHER}&step=tools` },
  { name: 'connect-4-tools-known', path: `/connect?id=${KNOWN}&step=tools` },
  {
    name: 'connect-4-tools-second',
    path: `/connect?id=${SECOND}&step=tools`,
    act: (p) => p.getByText('Not in this tier').waitFor(),
  },
  { name: 'connect-4-tools-joined', path: `/connect?id=${JOINED}&step=tools` },
  { name: 'connect-5-review', path: `/connect?id=${MAIN}&step=review` },
  { name: 'connect-5-data', path: `/connect?id=${MAIN}&step=review`, act: click('Where its data is') },
  { name: 'connect-5-review-joined', path: `/connect?id=${JOINED}&step=review` },
  { name: 'connect-5-review-other', path: `/connect?id=${OTHER}&step=review` },
  { name: 'connect-5-review-known', path: `/connect?id=${KNOWN}&step=review` },
  { name: 'connect-5-review-second', path: `/connect?id=${SECOND}&step=review` },
  { name: 'connect-5-problems', path: '/connect?id=40000000-0000-4000-8000-000000000006&step=review' },
  { name: 'connections', path: '/connections' },
  { name: 'connection-overview', path: `/connections/${MAIN}` },
  {
    name: 'connection-menu',
    path: `/connections/${MAIN}`,
    act: (p) => p.getByRole('button', { name: 'More actions' }).click(),
  },
  {
    name: 'connection-into-workspace',
    path: `/connections/${MAIN}`,
    act: async (p) => (
      await p.getByRole('button', { name: 'More actions' }).click(),
      await click('Add to a workspace')(p),
      await p.getByRole('dialog').getByText('Goes into').waitFor()
    ),
  },
  { name: 'connection-private', path: `/connections/${PRIVATE}` },
  { name: 'connection-other', path: `/connections/${OTHER}` },
  { name: 'connection-other-tools', path: `/connections/${OTHER}?view=tools` },
  { name: 'connection-known', path: `/connections/${KNOWN}` },
  { name: 'connection-second', path: `/connections/${SECOND}` },
  { name: 'connection-ready', path: `/connections/${WORKDAYS}` },
  { name: 'connection-visit', path: `/connections/${VISIT}` },
  { name: 'connection-visit-tools', path: `/connections/${VISIT}?view=tools` },
  { name: 'connection-visit-test', path: `/connections/${VISIT}?view=test` },
  { name: 'connection-safety', path: `/connections/${SAFETY}` },
  { name: 'connection-joined', path: `/connections/${JOINED}` },
  { name: 'connection-joined-test', path: `/connections/${JOINED}?view=test` },
  {
    name: 'connection-joined-tools',
    path: `/connections/${JOINED}?view=tools`,
    act: async (p) => {
      const tool = p.getByRole('button', { name: /^Book leave/ });
      while (!(await tool.count())) await p.getByRole('button', { name: 'Next page' }).click();
      await tool.click();
    },
  },
  { name: 'connection-tools', path: `/connections/${MAIN}?view=tools` },
  {
    name: 'connection-test',
    path: `/connections/${MAIN}?view=test`,
    act: async (p) => (await click('Run')(p), await p.getByText('The tool answered').waitFor()),
  },
  { name: 'connection-test-details', path: `/connections/${PRICES}?view=test` },
  // A tool can ask for more than fits above the answer.
  {
    name: 'connection-test-many',
    path: `/connections/${PRICES}?view=test`,
    before: async (page) => {
      const names = ['service', 'region', 'currency', 'since', 'until', 'sort', 'page', 'page_size'];
      const text = { type: 'string', description: 'Something to look for. Example: Contoso' };
      const inputSchema = {
        type: 'object',
        required: ['page'],
        properties: Object.fromEntries(names.map((n) => [n, text])),
      };
      await page.route(`**/api/connections/${PRICES}`, async (route) => {
        const c = await (await route.fetch()).json();
        await route.fulfill({ json: { ...c, tools: c.tools.map((t) => ({ ...t, inputSchema })) } });
      });
    },
    act: async (p) => {
      // What the tool can't do without comes first, with its example.
      if ((await p.locator('.inputs input').first().inputValue()) !== 'Contoso') throw new Error('No example.');
      await p.getByRole('button', { name: '4 more to fill in' }).click();
      await p.getByRole('button', { name: 'Back to the first' }).waitFor();
      await p.unroute(`**/api/connections/${PRICES}`);
    },
  },
  {
    name: 'connection-test-deep',
    path: `/connections/${MAIN}?view=test`,
    act: async (p) => (
      await click('Run')(p),
      await p.getByRole('button', { name: 'Details' }).click(),
      await p.getByText('Recorded by this Studio').first().waitFor()
    ),
  },
  { name: 'connection-history', path: `/connections/${MAIN}?view=history` },
  { name: 'plugins', path: '/plugins' },
  { name: 'plugin-about', path: `/plugins/${PLUGIN}?view=about` },
  { name: 'plugin-connections', path: `/plugins/${PLUGIN}?view=connections` },
  { name: 'plugin-skills', path: `/plugins/${PLUGIN}?view=skills` },
  { name: 'plugin-deploy', path: `/plugins/${PLUGIN}?view=deploy` },
  { name: 'plugin-questions', path: `/plugins/${PLUGIN}?view=questions` },
  { name: 'plugin-questions-asked', path: `/plugins/${PLUGIN}?view=questions`, act: askThemAll },
  { name: 'plugin-questions-unconnected', path: `/plugins/${PLUGIN}?view=questions`, act: unconnected },
  {
    name: 'plugin-questions-wiqd',
    path: `/plugins/${PLUGIN}?view=questions`,
    act: async (p) => (await askThemAll(p), await click('Use them in WIQD')(p)),
  },
  // What waits for a decision
  { name: 'decide', path: '/connections?view=decide' },
  { name: 'decide-send-back', path: '/connections?view=decide', act: click('Send back') },
  { name: 'decide-changed', path: '/connections?view=decide', act: decideAbout(/Changed$/) },
  { name: 'decide-new', path: '/connections?view=decide', act: decideAbout(/New$/) },
  { name: 'decide-nothing', path: '/connections?view=decide', before: withNothing },
  // The addresses that these pages had before.
  {
    name: 'moved-govern',
    path: '/govern?view=approvals',
    act: (p) => p.getByRole('tab', { name: 'To decide' }).waitFor(),
  },
  { name: 'moved-observe', path: '/observe?view=audit', act: (p) => p.locator('.compare-table').waitFor() },
  { name: 'moved-paths', path: '/paths?on=direct', act: (p) => p.getByText('What matters to you?').waitFor() },
  ...['signins', 'words', 'dlp', 'audit', 'inventory', 'sent', 'usage', 'dashboard', 'private'].map((id) => ({
    name: `proof-${id}`,
    path: '/guide',
    act: openProof(id),
  })),
  // Show: a question on its way. First every kind of route before anybody asks, then what happened.
  { name: 'show', path: '/show' },
  { name: 'show-nothing', path: '/show', before: withNothing },
  { name: 'show-questions', path: '/show', act: click('Questions') },
  ...Object.entries(ROUTES).flatMap(([kind, id]) => [
    { name: `show-route-${kind}`, path: '/show', before: withRoute(id) },
    { name: `show-route-${kind}-4`, path: '/show', before: withRoute(id), act: stopAt(4) },
  ]),
  { name: 'show-route-several', path: '/show', before: withRoute(MAIN, PRICES, JOINED), act: stopAt(3) },
  { name: 'show-unconnected', path: '/show', act: unconnected },
  {
    name: 'show-connect',
    path: CASES_ASKED,
    act: async (p) => (await unconnected(p), await click('Connect and ask')(p), await p.getByRole('dialog').waitFor()),
  },
  {
    name: 'show-connect-many',
    path: '/show?with=Contoso+Connection+Lab+(every+path)',
    before: withPlugins,
    act: async (p) => (await unconnected(p), await click('Connect and ask')(p)),
  },
  {
    name: 'show-left-out',
    path: '/show?with=Employee+desk&q=What+is+the+meaning+of+life%3F',
    act: async (p) => (await click('Ask Copilot')(p), await p.getByText('out.').first().waitFor()),
  },
  {
    name: 'show-gave-up',
    path: CASES_ASKED,
    before: (p) =>
      p.route('**/copilot/ask', (route) => {
        const { question } = route.request().postDataJSON();
        const nothing = { answer: '', label: '', looked: [], skills: [], calls: [], pause: null };
        const run = { question, at: new Date().toISOString(), ms: 14_000, task: 't', conversation: 'c' };
        return route.fulfill({ json: { ...run, ...nothing, state: 'failed' } });
      }),
    act: async (p) => (await click('Ask Copilot')(p), await p.getByText('That can pass').waitFor()),
  },
  { name: 'show-asked', path: CASES_ASKED, act: askCopilot('Copilot sent') },
  ...[1, 2, 4, 5, 6].map((n) => ({
    name: `show-asked-${n}`,
    path: CASES_ASKED,
    act: async (p) => (await askCopilot('Copilot sent')(p), await stopAt(n)(p)),
  })),
  // What the logs know about the same question, a few seconds later
  ...[1, 3, 4, 5].map((n) => ({
    name: `show-details-${n}`,
    path: CASES_ASKED,
    act: async (p) => (
      await askCopilot('Copilot sent')(p),
      await stopAt(n)(p),
      await p.getByRole('radio', { name: 'Details' }).click({ timeout: 30_000 })
    ),
  })),
  {
    name: 'show-found',
    path: CASES_ASKED,
    act: async (p) => (
      await askCopilot('Copilot sent')(p),
      await stopAt(1)(p),
      await click('Is it in Purview yet?')(p),
      await p.locator('.seen-here .there').first().waitFor()
    ),
  },
  {
    name: 'show-why-not',
    path: '/show',
    before: withRoute(ROUTES.managed),
    act: async (p) => (
      await stopAt(4)(p),
      await p.locator('.seen-here .missing').first().click(),
      await p.getByText('Not here').first().waitFor()
    ),
  },
  {
    name: 'show-large',
    path: CASES_ASKED,
    act: async (p) => (await askCopilot('Copilot sent')(p), await click('Show it large')(p)),
  },
  {
    name: 'show-running',
    path: CASES_ASKED,
    act: async (p) => (
      await p.route('**/api/copilot/ask', () => {}),
      await click('Ask Copilot')(p),
      await p.getByText('Copilot is working on it').waitFor()
    ),
  },
  { name: 'show-card', path: '/show?with=Employee+desk&ask=card', act: askCopilot('A rule in Purview stopped it') },
  { name: 'show-trick', path: '/show?with=Employee+desk&ask=trick', act: askCopilot('own check stopped it') },
  {
    name: 'show-sign-in',
    path: '/show?with=Travel+desk&q=May+I+spend+240+dollars+on+a+hotel%3F',
    act: askCopilot('wants to know who'),
  },
  {
    name: 'show-confirm',
    path: '/show?with=Employee+desk&q=Raise+a+case%3A+my+badge+is+dead',
    act: askCopilot('asks you first'),
  },
  {
    name: 'show-allowed',
    path: '/show?with=Employee+desk&q=Raise+a+case%3A+my+badge+is+dead',
    act: async (p) => (
      await askCopilot('asks you first')(p),
      await click('Allow it')(p),
      await p.getByText('allowed by you').first().waitFor()
    ),
  },
  // Compare: what each portal has about each connection
  {
    name: 'compare',
    path: '/show?tab=compare',
    act: (p) =>
      p
        .getByText(/^\d+ (question|call)s?$/)
        .first()
        .waitFor(),
  },
  { name: 'compare-many', path: '/show?tab=compare', before: withPlugins },
  ...['Admin center', 'Defender', 'Access'].map((portal) => ({
    name: `compare-${portal.split(' ')[0].toLowerCase()}`,
    path: '/show?tab=compare',
    act: (p) => p.getByRole('radio', { name: portal }).click(),
  })),
  {
    name: 'compare-record',
    path: '/show?tab=compare',
    act: async (p) => (await p.locator('.record-line').first().click(), await p.getByText('As in Purview').waitFor()),
  },
  // A search goes on while somebody does something else, or loads the page again.
  { name: 'search-running', path: '/show?tab=compare', before: slowSearch },
  { name: 'search-away', path: '/show?tab=compare', before: slowSearch, act: leaveSearch },
  {
    name: 'search-news',
    path: '/show?tab=compare',
    before: slowSearch,
    act: async (p) => (await leaveSearch(p), await endSearch(p), await p.getByText('for you').waitFor()),
  },
  {
    name: 'search-reloaded',
    path: '/show?tab=compare',
    before: slowSearch,
    act: async (p) => {
      await leaveSearch(p);
      await p.goto(new URL('/plugins', p.url()).href, { waitUntil: 'networkidle' });
      await p.getByRole('img', SEARCHING).waitFor();
      await endSearch(p);
      await p.getByRole('img', { name: 'Purview has answered' }).waitFor();
      await p.getByRole('link', { name: 'Show' }).click();
      await p.locator('.record-line').first().waitFor();
      if (await p.getByRole('img', { name: 'Purview has answered' }).count()) throw new Error('It is still news.');
    },
  },
  // Get ready
  { name: 'ready', path: '/show?tab=ready' },
  {
    name: 'ready-tried',
    path: '/show?tab=ready',
    before: onlyFirstPlugin,
    act: async (p) => (await click('Try them all')(p), await p.getByText('Everything works').waitFor()),
  },
  { name: 'ready-many', path: '/show?tab=ready', before: withPlugins, act: unconnected },
  {
    name: 'ready-tour',
    path: '/show?tab=ready',
    before: withPlugins,
    act: async (p) => (await unconnected(p), await click('Connect them all')(p)),
  },
  {
    name: 'ready-tour-next',
    path: '/show?tab=ready',
    before: withPlugins,
    act: async (p) => {
      // Microsoft's own page opens in a new tab. Here, an empty one is enough.
      await p.context().route('https://substrate.office.com/**', (route) => route.fulfill({ body: '' }));
      await unconnected(p);
      await click('Connect them all')(p);
      const tour = p.getByRole('dialog');
      await tour.getByRole('link', { name: 'Connect' }).click();
      await tour.getByRole('link', { name: "It's connected, next" }).click();
      await tour.getByText(/^2 of/).waitFor();
      await p.bringToFront();
    },
  },
  {
    name: 'ready-tenant',
    path: '/show?tab=ready&of=tenant',
    act: (p) => p.getByText('things are in place').waitFor(),
  },
  // A system that an administrator still has to approve, wherever somebody meets it.
  { name: 'waits-show', path: '/show?with=Employee+desk', before: withWaiting, act: click('Get it approved') },
  {
    name: 'waits-show-looked',
    path: '/show?with=Employee+desk',
    before: withWaiting,
    expects: /409 \(Conflict\)/,
    act: async (p) => (
      await p.route('**/opened', (route) =>
        route.fulfill({
          status: 409,
          json: { error: 'connect_first', message: 'Connect first.', link: 'https://make.powerapps.com/x' },
        }),
      ),
      await click('Get it approved')(p),
      await click('Look now')(p),
      await p.getByText('Now connect to it once').waitFor()
    ),
  },
  { name: 'waits-ready', path: '/show?tab=ready', before: withWaiting },
  { name: 'waits-tenant', path: '/show?tab=ready&of=tenant', before: withWaiting },
  {
    name: 'waits-litellm',
    path: '/show?tab=ready&of=tenant',
    act: async (p) => (
      await p.locator('.tenant-check', { hasText: 'LiteLLM' }).getByRole('button', { name: 'Show how' }).click(),
      await p.getByText('sk-made').waitFor()
    ),
  },
  { name: 'waits-questions', path: `/plugins/${PLUGIN}?view=questions`, before: withWaiting },
  { name: 'waits-connection', path: `/connections/${KNOWN}`, before: withWaiting },
  { name: 'waits-test', path: `/connections/${KNOWN}?view=test`, before: withWaiting },
  // The address that this page had before.
  { name: 'gateways', path: '/gateways', act: (p) => p.getByText('can block single tools').waitFor() },
  {
    name: 'gateways-second',
    path: '/systems?view=gateways',
    act: async (p) => {
      const second = p.getByRole('button', { name: /apim-contoso/ });
      while (!(await second.count())) await p.getByRole('button', { name: 'Next page' }).first().click();
      await second.click();
      await p.getByText("This tier can't join a network").waitFor();
    },
  },
  // The setup page, drawn from made-up states.
  ...Object.keys(SETUP_VIEWS).map((name) => ({ name, setup: name })),
  { name: 'setup-3-changes', setup: 'setup-3-choose', act: click('What changes in my tenant') },
  { name: 'setup-5-confirm', setup: 'setup-5-ready', act: click('Remove everything') },
];

/** Runs in the page. Reports scrolling, clipping and anything that leaves the window. */
function inspect() {
  const problems = [];
  const page = document.scrollingElement;
  const { innerWidth: w, innerHeight } = window;
  // A narrow window that isn't tall may scroll down. Everything on the page has to be within its height then.
  const h =
    w < 1100 && innerHeight < 1259 ? Math.max(innerHeight, document.querySelector('.app').clientHeight) : innerHeight;
  if (page.scrollHeight > h + 1 || page.scrollWidth > w + 1) {
    problems.push(`the page scrolls: ${page.scrollWidth}x${page.scrollHeight} in ${w}x${h}`);
  }
  const label = (el) => {
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''} "${(el.textContent ?? '').trim().slice(0, 40)}"`;
  };
  /** In a low, narrow window, a long dialog scrolls inside. Then its parts may be anywhere. */
  const inScroll = (el) => h > innerHeight && el.closest('.dialog') && !el.matches('.dialog');
  const shortened = (el) =>
    el.closest('.clip, .clip-2, .clip-3, .clip-4, .clip-6, .map-system, .answer, .code, svg, select, textarea');
  /** Part of a line that ends in "…" when it is too long. The line itself is measured instead. */
  const inLine = (el) => el.parentElement.closest('.clip');
  /** Text that people turn like pages goes on at the right of its box, where nobody sees it. */
  const flows = (el) => el.closest('.flowing-text');
  for (const text of document.querySelectorAll('.flowing-text')) {
    const more = text.scrollWidth > text.clientWidth + 1;
    if (more !== Boolean(text.closest('.flowing').querySelector('.pager'))) {
      problems.push(`${more ? 'text without' : 'needless'} pages: ${label(text)}`);
    }
  }
  for (const el of document.querySelectorAll('#root *, .tip:popover-open, .tip:popover-open *')) {
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || el.closest('[aria-hidden="true"], .sr')) continue;
    if (inLine(el) || flows(el) || inScroll(el)) continue;
    // Text for screen readers only.
    if (style.clipPath.startsWith('inset(50%')) continue;
    const scrolls = /(auto|scroll)/.test(style.overflowY + style.overflowX);
    if (
      scrolls &&
      !(h > innerHeight && el.matches('.dialog')) &&
      (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) &&
      !el.matches('textarea, .code')
    ) {
      problems.push(`scrolls inside: ${label(el)}`);
    }
    const box = el.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) continue;
    // What floats above the page doesn't move with it.
    const end = el.closest('.veil, .toasts, .tip') ? innerHeight : h;
    if (box.right > w + 1 || box.bottom > end + 1 || box.left < -1 || box.top < -1) {
      if (!el.closest('.petal, svg'))
        problems.push(`outside the window: ${label(el)} at ${Math.round(box.right)}x${Math.round(box.bottom)}`);
    }
    if (
      style.overflowY === 'hidden' &&
      !shortened(el) &&
      el.scrollHeight > el.clientHeight + 2 &&
      !el.matches('button, .window')
    ) {
      problems.push(`cut off by ${el.scrollHeight - el.clientHeight}px: ${label(el)}`);
    }
    if (el.matches('.window') && el.scrollHeight > el.clientHeight + 8) {
      problems.push(`list cut off by ${el.scrollHeight - el.clientHeight}px: ${label(el)}`);
    }
    // Shortened text must end on a whole line, never halfway through one.
    if (el.matches('.clip-2, .clip-3, .clip-4, .clip-6')) {
      const line = parseFloat(style.lineHeight);
      const part = (el.clientHeight + 0.5) % line;
      if (line && part > 2) problems.push(`line cut in half: ${label(el)}`);
    }
  }
  // Children taller or wider than the card that holds them.
  for (const card of document.querySelectorAll(
    '.card, .glass, .path-card, .item, .panel, .finding, .dialog, .line, .option, .piece, .cards > section',
  )) {
    const outer = card.getBoundingClientRect();
    if (h > innerHeight && card.matches('.dialog')) continue;
    // A dialog floats above the page, also when a card opened it.
    const floats = (el) => el.closest('.veil') !== card.closest('.veil');
    for (const el of card.querySelectorAll('*')) {
      if (
        inLine(el) ||
        flows(el) ||
        floats(el) ||
        el.closest('.sr, .sheet, .found, svg, [aria-hidden="true"]') ||
        getComputedStyle(el).position === 'fixed'
      )
        continue;
      const inner = el.getBoundingClientRect();
      if (inner.width < 1 || inner.height < 1) continue;
      if (inner.bottom > outer.bottom + 1 || inner.right > outer.right + 1) {
        problems.push(
          `spills out of ${label(card)}: ${label(el)} by ${Math.round(Math.max(inner.bottom - outer.bottom, inner.right - outer.right))}px`,
        );
        break;
      }
    }
  }
  // Neighbours that sit on top of each other.
  for (const parent of document.querySelectorAll('#root *')) {
    // Text in columns has parts in several of them, and its box goes around all of them.
    if (parent.closest('svg, .sr, .found, .flowing-text, [aria-hidden="true"]')) continue;
    const boxes = [...parent.children]
      .filter((el) => /static|relative/.test(getComputedStyle(el).position) && !el.matches('.petal, .sr, .window'))
      .map((el) => ({ el, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width >= 1 && box.height >= 1);
    for (let i = 1; i < boxes.length; i++) {
      const [a, b] = [boxes[i - 1], boxes[i]];
      const down = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
      const across = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
      // Lines of wrapped text share a box, so only blocks are compared.
      if (
        down > 2 &&
        across > 2 &&
        getComputedStyle(a.el).display !== 'inline' &&
        getComputedStyle(b.el).display !== 'inline'
      ) {
        problems.push(`overlap of ${Math.round(Math.min(down, across))}px: ${label(a.el)} and ${label(b.el)}`);
      }
    }
  }
  // The map places its parts itself, so they are compared with each other as well.
  const parts = [
    ...document.querySelectorAll('.map-hub, .map-system, .map-head, .map-empty, .map-copilot, .home-map > .fine-print'),
  ];
  parts.forEach((a, i) => {
    for (const b of parts.slice(i + 1)) {
      const [x, y] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
      const down = Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top);
      const across = Math.min(x.right, y.right) - Math.max(x.left, y.left);
      if (down > 1 && across > 1) problems.push(`overlap on the map: ${label(a)} and ${label(b)}`);
    }
  });
  // What has no room in the header breaks into a further line, and covers the page.
  const bar = document.querySelector('.bar')?.getBoundingClientRect();
  for (const el of document.querySelectorAll('.bar > *'))
    if (el.getBoundingClientRect().bottom > bar.bottom + 1) problems.push(`below the header: ${label(el)}`);
  // Buttons and words side by side that are wider than their column.
  for (const row of document.querySelectorAll('#root .row, #root .uses')) {
    // The number of a path sticks out of its sign on purpose.
    const over = row.scrollWidth - row.clientWidth - (row.querySelector('.tile-number') ? 4 : 0);
    if (over > 1 && getComputedStyle(row).overflowX === 'visible')
      problems.push(`too wide by ${over}px: ${label(row)}`);
  }
  // Lines that a browser leaves out: a gradient measured against a line that has no height or no width of its own.
  for (const line of document.querySelectorAll('#root svg [stroke^="url(#"]')) {
    const gradient = document.getElementById(line.getAttribute('stroke').slice(5, -1));
    const { width, height } = line.getBBox();
    const own = gradient?.getAttribute('gradientUnits') !== 'userSpaceOnUse';
    if (!gradient || (own && (width < 0.01 || height < 0.01)))
      problems.push(`line not drawn: ${line.id || line.tagName}`);
  }
  // Labels that belong inside a part of the route, although they aren't inside its element.
  for (const [inner, outer] of [
    ['.joined-why', '.backdrop'],
    ['.joined .zone.clear .place', '.backdrop'],
    ['.joined .zone.inside > *', '.tower'],
    ['.joined .wire.down .wire-text', '.tower'],
  ]) {
    const frame = document.querySelector(outer)?.getBoundingClientRect();
    if (!frame) continue;
    for (const el of document.querySelectorAll(inner)) {
      const box = el.getBoundingClientRect();
      const over = Math.max(
        frame.top - box.top,
        box.bottom - frame.bottom,
        frame.left - box.left,
        box.right - frame.right,
      );
      if (box.width && over > 1) problems.push(`leaves ${outer} by ${Math.round(over)}px: ${label(el)}`);
    }
  }
  // Contents that no longer fit the space they were given, and words cut off at the side.
  for (const el of document.querySelectorAll(
    '.flow, .step-grid, .stack, .fill, .step, .thirds, .review-body, .form, .system-facts, .accounts, .built-from',
  )) {
    const outer = el.getBoundingClientRect();
    for (const child of el.children) {
      const inner = child.getBoundingClientRect();
      if (inner.height < 1 || /absolute|fixed/.test(getComputedStyle(child).position)) continue;
      const over = Math.max(outer.top - inner.top, inner.bottom - outer.bottom);
      if (over > 2) {
        problems.push(`no room in ${label(el)}: ${label(child)} by ${Math.round(over)}px`);
        break;
      }
    }
  }
  for (const el of document.querySelectorAll('.flow h3, .piece b, .tile + span b, .stat-text > *, .switcher-button')) {
    if (!el.matches('.clip') && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline') {
      problems.push(`word cut off: ${label(el)}`);
    }
  }
  return [...new Set(problems)].slice(0, 8);
}

/** A Studio with sample data. Each window size has its own, so none of them sees what another one did. */
async function studio(port) {
  const server = spawn(process.execPath, ['apps/api/dist/server.mjs'], {
    cwd: root,
    env: { ...process.env, STUDIO_MODE: 'sample', PORT: String(port), WEB_ROOT: join(root, 'apps/web/dist') },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const base = `http://127.0.0.1:${port}`;
  const answers = () =>
    fetch(`${base}/healthz`).then(
      (r) => r.ok,
      () => false,
    );
  for (let i = 0; !(await answers()); i++) {
    if (i > 80) throw new Error('The Studio did not start.');
    await new Promise((r) => setTimeout(r, 200));
  }
  const main = `${base}/api/connections/${MAIN}`;
  const renamed = await fetch(main, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...(await (await fetch(main)).json()), displayName: LONG_NAME }),
  });
  if (!renamed.ok) throw new Error(`The main connection could not be renamed: ${await renamed.text()}`);
  return { base, stop: () => server.kill() };
}

/** Drags the window through all sizes in between, on each of these screens. Returns how many of them have problems. */
async function dragThrough(browser, screens, port) {
  const { base, stop } = await studio(port);
  const context = await browser.newContext({ viewport: { width: 1440, height: 780 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  let failed = 0;
  for (const screen of screens) {
    const found = new Map();
    try {
      await page.setViewportSize({ width: 1440, height: 780 });
      await screen.before?.(page);
      await page.goto(`${base}${screen.path}`, { waitUntil: 'networkidle' });
      await screen.act?.(page);
      for (const [width, height] of BETWEEN) {
        await page.setViewportSize({ width, height });
        let problems = [];
        // The page needs a moment to arrange itself anew. What is wrong only until then doesn't count.
        for (const pause of [80, 400, 1200]) {
          await page.waitForTimeout(pause);
          await page.evaluate(() =>
            Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
          );
          problems = await page.evaluate(inspect);
          if (!problems.length) break;
        }
        for (const problem of problems) {
          const kind = problem.replace(/\d+/g, 'n');
          found.set(kind, [...(found.get(kind) ?? []), { problem, at: `${width}x${height}` }]);
        }
      }
    } catch (error) {
      found.set('error', [{ problem: `could not be tested: ${error.message.split('\n')[0]}`, at: '' }]);
    }
    if (found.size) {
      failed++;
      const lines = [...found.values()].map(
        (all) =>
          `${all[0].problem}, at ${all.length} sizes: ${all
            .map((x) => x.at)
            .slice(0, 6)
            .join(' ')}`,
      );
      console.log(`\n✗ ${screen.name}\n  ${lines.slice(0, 8).join('\n  ')}`);
    }
    await page.evaluate(() => localStorage.clear()).catch(() => undefined);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
  await context.close();
  stop();
  return failed;
}

/** Goes through all screens in one window size. Returns how many of them have problems. */
async function walkThrough(browser, [width, height], port) {
  const { base, stop } = await studio(port);
  const setup = { view: {}, snapshot: () => setup.view };
  const setupPage = await serve(setup, 0);
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  let failed = 0;
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${m.text()} ${m.location().url.replace(base, '')}`));
  for (const screen of SCREENS) {
    if (!only.some((name) => screen.name.includes(name))) continue;
    errors.length = 0;
    let problems = [];
    try {
      await screen.before?.(page);
      if (screen.setup) {
        setup.view = SETUP_VIEWS[screen.setup];
        // Leaving first makes the browser load the page again, because only the part after # differs.
        await page.goto('about:blank');
        await page.goto(`http://127.0.0.1:${setupPage.port}/#${setupPage.secret}`, { waitUntil: 'networkidle' });
      } else {
        await page.goto(`${base}${screen.path}`, { waitUntil: 'networkidle' });
      }
      await page.locator('.app').waitFor();
      await screen.act?.(page);
      await page.waitForTimeout(250);
      // On a busy PC, a short animation can still be on its way.
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      problems = await page.evaluate(inspect);
      if (width === 1440) {
        const { violations } = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        problems.push(
          ...violations.map(
            (v) =>
              `accessibility: ${v.id} on ${v.nodes
                .slice(0, 2)
                .map((n) => n.target.join(' '))
                .join('; ')}`,
          ),
        );
      }
    } catch (error) {
      problems = [`could not be tested: ${error.message.split('\n')[0]}`];
    }
    const unexpected = errors.filter((e) => !screen.expects?.test(e));
    problems.push(...unexpected.map((e) => `error: ${e.slice(0, 160)}`));
    if (shots) await page.screenshot({ path: join(shots, `${screen.name}-${width}x${height}.png`) });
    if (problems.length) {
      failed++;
      console.log(`\n✗ ${screen.name} at ${width}x${height}\n  ${problems.join('\n  ')}`);
    }
    // The next screen starts without a workspace, and with the real answers.
    await page
      .evaluate(() =>
        ['studio.workspace', 'studio.audit', 'studio.known'].forEach((key) => localStorage.removeItem(key)),
      )
      .catch(() => undefined);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
  await context.close();
  stop();
  return failed;
}

try {
  if (shots) mkdirSync(shots, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' });
  const sizes = size ? [size.split('x').map(Number)] : SIZES;
  // Those that carry on where another one stopped can't be tested by themselves.
  const wanted = SCREENS.filter((s) => !s.setup && !s.follows && only.some((name) => s.name.includes(name)));
  const every = (n) => wanted.filter((_, i) => i % sizes.length === n);
  const walks = sizes.map((s, i) =>
    between ? dragThrough(browser, every(i), firstPort + i) : walkThrough(browser, s, firstPort + i),
  );
  const failed = (await Promise.all(walks)).reduce((a, b) => a + b, 0);
  await browser.close();
  console.log(failed ? `\n${failed} screens have problems.` : '\nAll screens fit at every size.');
  process.exit(failed ? 1 : 0);
} catch (error) {
  console.error(error);
  process.exit(1);
}
