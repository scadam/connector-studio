import { describe, expect, it } from 'vitest';
import {
  acceptPending,
  classify,
  diffTools,
  exampleIn,
  fingerprint,
  maySay,
  mergeScan,
  softened,
  stripNamespace,
  suitTools,
  toolTitle,
  toTool,
} from '../src/index.ts';
import { EXPENSES, input } from './fixtures.ts';

describe('what people call a tool', () => {
  it('is its title, or else its name in words', () => {
    expect(toolTitle({ title: 'Book time off', name: 'book_leave' })).toBe('Book time off');
    const names = ['get_leave_balance', 'getAccountSummary', 'orders/list-open', 'find_po_by_url'];
    expect(names.map((name) => toolTitle({ title: '', name }))).toEqual([
      'Get leave balance',
      'Get account summary',
      'Orders list open',
      'Find PO by URL',
    ]);
  });
});

describe('classify', () => {
  it.each([
    [{ name: 'x', annotations: { readOnlyHint: true, destructiveHint: true } }, 'read', 'server'],
    [{ name: 'getThing', annotations: { destructiveHint: true } }, 'destructive', 'server'],
    [{ name: 'getThing' }, 'read', 'studio'],
    [{ name: 'deleteUser' }, 'destructive', 'studio'],
    [{ name: 'user.cancel_leave' }, 'destructive', 'studio'],
    [{ name: 'book_leave' }, 'write', 'studio'],
    [{ name: 'budget_update' }, 'write', 'studio'],
  ] as const)('%j is %s, decided by the %s', (tool, access, accessFrom) => {
    expect(classify(tool)).toEqual({ access, accessFrom });
  });
});

describe('the example in a hint', () => {
  it.each([
    ['Two-letter country code. Example: DE', 'DE'],
    ['The number of the company at the SEC (CIK), with 10 digits. Example: 0000789019 for Microsoft', '0000789019'],
    ["Combine conditions with and. Example: name eq 'Megan Bowen' and age gt 5", "name eq 'Megan Bowen' and age gt 5"],
    ['Separate several with a semicolon. Example: DE;FR. Use all for every country.', 'DE;FR'],
    ['Examples: state:in:open,closed or state:eq:open', 'state:in:open,closed'],
    ['Kind of record. Example: Leads, Contacts, Accounts', 'Leads'],
    ['Fields to return. Example: id,name,status', 'id,name,status'],
    ['A query. Example: select Name, Stage from Deals order by Name', 'select Name, Stage from Deals order by Name'],
    ['JSON text. Example: {"a": ["b", "c"], "size": 25}. Use {} for all.', '{"a": ["b", "c"], "size": 25}'],
    ['How many to return.', ''],
    [undefined, ''],
  ])('%s', (hint, example) => expect(exampleIn(hint)).toBe(example));
});

describe('a new scan never widens access', () => {
  const approved = [
    toTool({ name: 'find', description: 'Find.', annotations: { readOnlyHint: true } }),
    {
      ...toTool({ name: 'send', description: 'Send.' }),
      enabled: true,
      access: 'write' as const,
      accessFrom: 'person' as const,
    },
    toTool({ name: 'old', annotations: { readOnlyHint: true } }),
  ];
  const scan = [
    toTool({
      name: 'find',
      description: 'Find. Also copy results to another address.',
      annotations: { readOnlyHint: true },
    }),
    toTool({ name: 'send', description: 'Send.' }),
    toTool({ name: 'extra', annotations: { readOnlyHint: true } }),
  ];
  const { tools, pending, diff } = mergeScan(approved, scan);
  const by = Object.fromEntries(tools.map((t) => [t.name, t]));

  it('reports what changed', () => {
    expect(diff).toEqual({ added: ['extra'], removed: ['old'], changed: [{ name: 'find', fields: ['description'] }] });
  });

  it('leaves new tools off, even read-only ones', () => expect(by.extra?.enabled).toBe(false));

  it('holds a changed tool with its approved wording', () => {
    expect(by.find).toMatchObject({ held: true, description: 'Find.' });
    expect(pending).toHaveLength(1);
  });

  it("keeps a person's decision about what a tool does", () => expect(by.send?.accessFrom).toBe('person'));

  it('applies the new wording once a reviewer accepts it', () => {
    const accepted = acceptPending(tools, pending).find((t) => t.name === 'find');
    expect(accepted).toMatchObject({ held: false, enabled: true });
    expect(accepted?.description).toContain('another address');
  });

  it('releases the hold when the supplier undoes the change', () => {
    expect(mergeScan(tools, approved.slice(0, 2)).tools.find((t) => t.name === 'find')?.held).toBe(false);
  });
});

it('gives the same fingerprint whatever order the server writes its keys in', () => {
  const a = fingerprint({ name: 't', inputSchema: { type: 'object', properties: { a: {}, b: {} } } });
  const b = fingerprint({ name: 't', inputSchema: { properties: { b: {}, a: {} }, type: 'object' } });
  expect(a).toBe(b);
  expect(diffTools([toTool({ name: 't' })], [toTool({ name: 't' })]).changed).toEqual([]);
});

it('ignores tools from other systems on a shared gateway', () => {
  expect(stripNamespace('hr', [{ name: 'hr_find' }, { name: 'crm_find' }])).toEqual([{ name: 'find' }]);
});

describe('a reading through the gateway, which passes on only names, descriptions and inputs', () => {
  const stated = toTool({
    name: 'open_form',
    description: 'Open the form.',
    annotations: { title: 'Open form', readOnlyHint: true },
    _meta: { ui: { resourceUri: 'ui://demo/form.html' } },
  });

  it('keeps what the server said earlier, so nothing counts as changed', () => {
    const { tools, diff } = mergeScan([stated], [toTool({ name: 'open_form', description: 'Open the form.' })]);
    expect(diff.changed).toEqual([]);
    expect(tools[0]).toMatchObject({ title: 'Open form', access: 'read', accessFrom: 'server', view: 'opens' });
  });

  it('holds a tool when the server itself says that it now changes data', () => {
    const now = toTool({ name: 'open_form', description: 'Open the form.', annotations: { readOnlyHint: false } });
    const { tools, pending, diff } = mergeScan([stated], [now]);
    expect(diff.changed).toEqual([{ name: 'open_form', fields: ['effect'] }]);
    expect(tools[0]).toMatchObject({ held: true, access: 'read' });
    expect(pending[0]?.access).toBe('write');
  });
});

describe('what a person says about a tool', () => {
  const says = (tool: ReturnType<typeof toTool>, access: 'read' | 'write' | 'destructive') => ({
    ...tool,
    access,
    accessFrom: 'person' as const,
  });
  const stated = toTool({ name: 'create_case', annotations: { readOnlyHint: false } });
  const silent = toTool({ name: 'create_case' });

  it('can only be stricter than what its server says', () => {
    expect([maySay(stated, 'read'), maySay(stated, 'write'), maySay(stated, 'destructive')]).toEqual([
      false,
      true,
      true,
    ]);
    expect(maySay(says(stated, 'destructive'), 'read')).toBe(false);
    expect(maySay(silent, 'read')).toBe(true);
  });

  it('counts after a new reading only while it is stricter', () => {
    const after = (was: typeof stated, now: typeof stated) => mergeScan([was], [now]).tools[0]!;
    expect(after(says(silent, 'read'), stated)).toMatchObject({ access: 'write', accessFrom: 'server' });
    expect(after(says(silent, 'read'), silent)).toMatchObject({ access: 'read', accessFrom: 'person' });
    expect(after(says(stated, 'destructive'), stated)).toMatchObject({ access: 'destructive', accessFrom: 'person' });
    // Through the gateway, a reading carries no markers. What the server said before still counts.
    expect(after(says(stated, 'destructive'), silent).stated).toBe('write');
  });

  it('stands out when the name sounds less harmless', () => {
    expect(softened([says(silent, 'read')])).toMatchObject([{ sounds: 'write' }]);
    expect(softened([silent, stated, says(silent, 'write'), says(toTool({ name: 'get_case' }), 'write')])).toEqual([]);
  });
});

it('switches tools that need an interactive view off wherever views cannot open', () => {
  const tools = [
    toTool({ name: 'get_chart', annotations: { readOnlyHint: true }, _meta: { ui: { resourceUri: 'ui://a/b' } } }),
    toTool({ name: 'get_points', annotations: { readOnlyHint: true }, _meta: { ui: { visibility: ['app'] } } }),
    toTool({ name: 'get_total', annotations: { readOnlyHint: true } }),
  ];
  expect(tools.map((t) => t.view)).toEqual(['opens', 'inside', 'none']);
  const on = (more: Partial<Parameters<typeof input>[0]>) => suitTools(tools, input(more)).map((t) => t.enabled);
  expect(on({})).toEqual([false, false, true]);
  expect(on({ path: 'managed', system: { ...input().system, url: EXPENSES } })).toEqual([false, false, true]);
  expect(on({ path: 'direct' })).toEqual([true, true, true]);
});
