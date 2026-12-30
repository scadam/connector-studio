import { describe, expect, it } from 'vitest';
import apis from '../data/rest-apis.json';
import connectors from '../data/connectors.json';
import demos from '../data/demos.json';
import servers from '../data/mcp-servers.json';
import {
  type ApiEntry,
  canTake,
  type Connection,
  type ConnectorEntry,
  type Demo,
  findSystems,
  type McpEntry,
  summarize,
  systemsOf,
} from '../src/index.ts';
import { connection, input } from './fixtures.ts';

const lists = {
  mcp: servers.entries as McpEntry[],
  api: apis.entries as ApiEntry[],
  connectors: connectors.entries as ConnectorEntry[],
  demos: (demos as unknown as Demo[]).map(summarize),
};
const find = (text: string, connections: Connection[] = []) => findSystems(systemsOf({ ...lists, connections }), text);
const names = (text: string) => find(text).found.map((s) => s.name);

describe('one search for every list', () => {
  it('has a system once, with what works first', () => {
    const [salesforce] = find('salesforce').found;
    expect(salesforce!.ways.map((w) => w.kind)).toEqual(['mcp', 'connector', 'demo', 'api']);
    expect(salesforce!.ways.map(canTake)).toEqual([true, true, true, false]);
  });

  it('starts with what is connected already, whatever its name says about the way there', () => {
    const { system } = input();
    const through = connection({ displayName: 'Salesforce (demo, via API Management)', demo: 'salesforce', system });
    const own = connection({ displayName: 'Tickets', system: { ...system, entry: 'atlassian' } });
    const gone = connection({ displayName: 'Salesforce (old)', state: 'retired' });
    const [salesforce] = find('salesforce', [through, own, gone]).found;
    expect(salesforce!.ways.filter((w) => w.kind === 'connected')).toEqual([
      { kind: 'connected', connection: through },
    ]);
    expect(find('tickets', [through, own]).found[0]!.ways.map((w) => w.kind)).toContain('demo');
  });

  it('calls a system what somebody typed, although another list has another name for it', () => {
    expect(names('atlassian')[0]).toBe('Atlassian (Jira and Confluence)');
    expect(find('atlassian').found[0]!.ways.map((w) => w.kind)).toContain('demo');
    expect(names('monday')).toEqual(['monday.com']);
    expect(names('S/4 hana')[0]).toBe('SAP S/4HANA');
  });

  it('puts well-known names first', () => {
    expect([names('teams')[0], names('share')[0]]).toEqual(['Work IQ Teams MCP', 'SharePoint']);
    expect(names('teams').slice(0, 2)).toContain('Microsoft Teams');
  });

  it('also goes by the kind of work, by whole words', () => {
    expect(names('finance')).toContain('SAP S/4HANA');
    expect(names('hr')).toContain('Workday');
    expect(names('hr')).not.toContain('Ahrefs');
  });

  it('puts what nobody can connect last, unless that is what somebody asked for', () => {
    const possible = find('finance').found.map((s) => s.ways.some(canTake));
    expect(possible).toContain(false);
    expect(possible.indexOf(false)).toBeGreaterThan(possible.lastIndexOf(true));
    const [figma] = find('figma').found;
    expect([figma!.name, figma!.ways.some(canTake)]).toEqual(['Figma', false]);
  });

  it('guesses what somebody meant, and finds nothing for nonsense', () => {
    expect(find('saleforce')).toMatchObject({ guessed: true, found: [{ name: 'Salesforce' }, {}] });
    expect(find('zzzz').found).toEqual([]);
    expect(find('  ').found).toEqual([]);
  });
});
