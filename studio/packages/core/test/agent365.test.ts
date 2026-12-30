import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  builtName,
  builtToolName,
  builtUrl,
  canBuildWith,
  type ConnectorEntry,
  countUses,
  findConnectors,
  guessConnectors,
  isExampleOf,
  isOwnServer,
  methodOf,
  needsOpening,
  openedTools,
  OPTIONS,
  pieceFrom,
  pieceOf,
  plannedTool,
  readyPermission,
  readyUrl,
  recipeText,
  serverOf,
  toTool,
} from '../src/index.ts';
import { connection, input } from './fixtures.ts';

const file = new URL('../data/connectors.json', import.meta.url);
const { entries } = JSON.parse(readFileSync(file, 'utf8')) as { entries: ConnectorEntry[] };
const named = (name: string) => entries.find((e) => e.name === name)!;
const at = (url: string, more = {}) => input({ path: 'managed', system: { ...input().system, url, ...more } });
const weather = pieceFrom(named('MSN Weather'));
const now = { id: 'CurrentWeather', title: 'Current weather', description: '', access: 'read' as const };

describe('the ways to Microsoft', () => {
  it('knows them by the address', () => {
    const host = 'https://agent365.svc.cloud.microsoft';
    expect(methodOf(at('https://api.contoso.com'))).toBe('connected');
    expect(methodOf(at(`${host}/agents/servers/ext_orders`))).toBe('registered');
    expect(methodOf(at(`${host}/agents/servers/ext_orders/tenants/1`))).toBe('registered');
    expect(methodOf(at(readyUrl('mcp_SAPServer')))).toBe('ready');
    expect(methodOf(at(builtUrl('Default-1', 'new_studio_visit')))).toBe('composed');
  });

  it('has one option for each connection, and a place for all of them', () => {
    const options = (c: ReturnType<typeof input>) => OPTIONS.filter((o) => isExampleOf(o, c)).map((o) => o.id);
    expect(options(at('https://api.contoso.com'))).toEqual(['connected-mcp']);
    expect(options(at('https://api.contoso.com', { kind: 'openapi' }))).toEqual(['connected-api']);
    expect(options(at(builtUrl('Default-1', 'x')))).toEqual(['composed']);
    expect(options(input({ path: 'direct' }))).toEqual(['direct']);
    expect(options(input({ path: 'gateway' }))).toEqual(['own-azure']);
    expect(options(input({ path: 'registered' }))).toEqual(['registered-azure']);
  });

  it('only lets the Studio change servers that it built', () => {
    expect(isOwnServer(builtUrl('Default-1', 'new_studio_visit'))).toBe(true);
    expect(isOwnServer(builtUrl('Default-1', 'new_SalesforceAccounts'))).toBe(false);
    expect(isOwnServer('https://new_studio_visit.contoso.com/mcp')).toBe(false);
  });
});

describe('a server that is built from connectors', () => {
  it('never gets the name of a deleted one, because Agent 365 would mix them up', () => {
    const at = Date.parse('2026-12-30T01:34:00Z');
    const first = builtName('customer-visit-helper', at);
    expect(first).toMatch(/^new_studio_customer_visit_helper_[a-z0-9]{5}$/);
    expect(builtName('customer-visit-helper', at + 1000)).not.toBe(first);
    expect(builtName('a'.repeat(39) + '-very-long-name', at)).toMatch(/_a{39}_[a-z0-9]{5}$/);
  });

  it('gives tools short names that nobody else in the environment has', () => {
    expect(builtToolName('Customer visit helper', 'graph.mail.createDraftMessage')).toBe(
      'customer_create_draft_message',
    );
    const taken = new Set(['visit_get_item']);
    expect(builtToolName('Visit', 'GetItem', taken)).toBe('visit_get_item_2');
    const long = builtToolName('Procurement', 'ListPurchaseOrdersWithEveryLineAndSupplier');
    expect(long.length).toBeLessThanOrEqual(30);
    expect(long).not.toMatch(/_$/);
  });

  it('remembers which system each tool came from, and notices when it has to be built again', () => {
    const tool = plannedTool(weather, now, 'visit_weather_now');
    const system = { ...at(builtUrl('Default-1', 'x')).system, builtFrom: [weather] };
    expect(pieceOf(system, tool)).toEqual({ piece: weather, action: 'CurrentWeather' });
    const before = recipeText({ system, tools: [tool] });
    expect(recipeText({ system, tools: [{ ...tool, title: 'Weather now' }] })).toBe(before);
    expect(recipeText({ system, tools: [{ ...tool, enabled: false }] })).not.toBe(before);
  });

  it('keeps what somebody chose once the server lists its tools, and lets helpers only read', () => {
    const planned = [plannedTool(weather, now, 'visit_weather_now')];
    const listed = [
      toTool({ name: 'visit_weather_now', description: 'From Microsoft.', inputSchema: { type: 'object' } }),
      toTool({ name: 'list_tables', annotations: { readOnlyHint: true } }),
      toTool({ name: 'delete_row', annotations: { destructiveHint: true } }),
    ];
    const [mine, helper, risky] = openedTools(planned, listed);
    expect(mine).toMatchObject({
      title: 'Current weather',
      access: 'read',
      enabled: true,
      description: 'From Microsoft.',
    });
    expect([helper!.enabled, risky!.enabled]).toEqual([true, false]);
  });

  it('waits for Agent 365 before anybody can use it', () => {
    const c = connection({
      path: 'managed',
      system: { ...input().system, url: builtUrl('Default-1', 'x'), builtFrom: [weather] },
    });
    const scan = { at: '2026-12-29T10:00:00Z', via: 'server' as const, added: [], removed: [], changed: [] };
    expect(needsOpening({ ...c, lastScan: null })).toBe(true);
    expect(needsOpening({ ...c, lastScan: scan })).toBe(false);
    expect(needsOpening({ ...c, system: { ...c.system, url: 'https://api.contoso.com' }, lastScan: null })).toBe(false);
  });
});

describe('the list of connectors', () => {
  it('counts every connector once', () => {
    const uses = countUses(entries);
    expect(Object.values(uses).reduce((a, b) => a + b, 0)).toBe(entries.length);
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
  });

  it('gives a ready-made one an address, and the permission for it', () => {
    const url = serverOf(named('Salesforce'));
    expect(url).toMatch(/^https:\/\/agent365\.svc\.cloud\.microsoft\/agents\/servers\/mcp_/);
    expect(readyPermission(url)).toBe('Salesforce');
    expect(serverOf(named('MSN Weather'))).toBe('');
    // Whatever can't be used isn't offered for a new server either.
    expect(entries.filter((e) => e.how === 'none').some(canBuildWith)).toBe(false);
  });

  it('finds one by its name first, also when it is written differently', () => {
    expect(findConnectors(entries, { text: 'service now' })[0]!.name).toBe('ServiceNow');
    expect(findConnectors(entries, { text: 'sql server' })[0]!.name).toBe('SQL Server');
    expect(findConnectors(entries, { how: 'server', account: 'own' }).every((e) => e.accounts.includes('own'))).toBe(
      true,
    );
    expect(findConnectors(entries, { text: 'salesfroce' })).toEqual([]);
    expect(guessConnectors(entries, 'salesfroce').map((e) => e.name)).toContain('Salesforce');
  });
});
