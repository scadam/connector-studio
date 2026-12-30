import { describe, expect, it } from 'vitest';
import apis from '../data/rest-apis.json';
import servers from '../data/mcp-servers.json';
import demos from '../data/demos.json';
import {
  ApiEntry,
  blankName,
  blanksIn,
  closestDemo,
  fillIn,
  findEntries,
  guessEntries,
  isNamed,
  McpEntry,
  NEEDS,
  type SystemEntry,
} from '../src/index.ts';

const mcp = servers.entries.map((e) => McpEntry.parse(e));
const api = apis.entries.map((e) => ApiEntry.parse(e));

describe('the lists of systems', () => {
  it('names every system once', () => {
    for (const list of [mcp, api] as SystemEntry[][]) {
      expect(new Set(list.map((e) => e.id)).size).toBe(list.length);
      expect(new Set(list.map((e) => e.name)).size).toBe(list.length);
    }
  });

  it('says what a customer needs, and never against what the server did in the test', () => {
    for (const e of mcp) {
      const missing = e.needs === 'absent';
      expect([e.name, e.url === '', e.does === '']).toEqual([e.name, missing, missing]);
      if (missing) expect(['absent', 'unconfirmed'], e.name).toContain(e.seen);
      else if (e.needs === 'nothing') expect(['open', 'other'], e.name).toContain(e.seen);
      else expect(e.account, e.name).not.toBe('');
      // Where each person just signs in, Copilot has to be able to register itself.
      if (e.needs === 'account' && e.way) expect(['oauth-dynamic', 'entra'], e.name).toContain(e.way);
    }
  });

  it('uses words that an administrator knows', () => {
    const jargon = /\b(DCR|CIMD|SSE|redirect URI|allowlist|endpoint|IAM|SKU|entitlement|permitted)\b/i;
    const texts = [...mcp, ...api].flatMap((e) => [e.does, e.account, e.note].map((t) => `${e.name}: ${t}`));
    expect(texts.filter((t) => jargon.test(t) || t.includes(';') || t.includes('—'))).toEqual([]);
  });

  it('offers only demos that exist', () => {
    const known = new Set(demos.map((d) => d.id));
    const offered = [...mcp, ...api].flatMap((e) => closestDemo(e)?.id ?? []);
    expect(offered.filter((id) => !known.has(id))).toEqual([]);
  });
});

describe('finding a system', () => {
  it('starts with what needs nothing, and ends with what nobody can connect', () => {
    const order = findEntries(mcp, {}).map((e) => e.needs);
    expect(order[0]).toBe('nothing');
    expect(order.at(-1)).toBe('absent');
    expect([...new Set(order)]).toEqual(NEEDS.filter((n) => order.includes(n)));
  });

  it('puts names above descriptions, and needs every word to match', () => {
    expect(findEntries(mcp, { text: 'slack' })[0]?.name).toBe('Slack');
    expect(findEntries(api, { text: 'sap finance' }).every((e) => e.vendor === 'SAP')).toBe(true);
    expect(findEntries(mcp, { text: 'jira' }).map((e) => e.name)).toContain('Atlassian (Jira and Confluence)');
    expect(findEntries(mcp, { text: 'slack', needs: 'nothing' })).toEqual([]);
  });

  it('knows a system however somebody spells it', () => {
    for (const text of ['SAP S/4HANA', 'SAP S4HANA', 's/4 hana', 'S4Hana']) {
      const found = findEntries(api, { text }).filter((e) => isNamed(e, text));
      expect([text, ...found.map((e) => e.id)]).toEqual([text, 'sap-s4hana-own', 'sap-s4hana-cloud']);
    }
    expect(findEntries(mcp, { text: 'mondaycom' })[0]?.name).toBe('monday.com');
  });

  it('guesses what somebody meant, and nothing when no name comes close', () => {
    const guess = (text: string) => guessEntries([...mcp, ...api], text).map((e) => e.name);
    const meant = { workdya: 'Workday', saphana: 'SAP S/4HANA', salesforse: 'Salesforce', servisenow: 'ServiceNow' };
    for (const [typed, name] of Object.entries(meant)) {
      expect([typed, guess(typed).length > 0, guess(typed).filter((n) => !n.startsWith(name))]).toEqual([
        typed,
        true,
        [],
      ]);
    }
    expect(guess('sucessfactors')).toContain('SAP SuccessFactors');
    expect([guess('qwerty'), guess('erp'), guess('')]).toEqual([[], [], []]);
  });

  it('leads to the demo of a system, or to one for the same kind of work', () => {
    const by = (id: string) => closestDemo(mcp.find((e) => e.id === id)!);
    expect(by('workday')).toEqual({ id: 'workday', same: true });
    expect(by('hibob')).toEqual({ id: 'workday', same: false });
    expect(by('microsoft-learn')).toBeNull();
  });
});

describe('addresses that differ for each customer', () => {
  const url = 'https://{account-host}/api/{database}?again={database}';

  it('asks for each blank once, in words', () => {
    expect(blanksIn(url)).toEqual(['account-host', 'database']);
    expect(['account-host', 'accountid', 'tenant_alias', 'yourOktaDomain', 'apiHost'].map(blankName)).toEqual([
      'Account address',
      'Account ID',
      'Tenant alias',
      'Your Okta domain',
      'API address',
    ]);
  });

  it('takes a pasted address, and keeps blanks that nobody filled', () => {
    expect(fillIn(url, { 'account-host': ' https://xy1.example.com/ ' })).toBe(
      'https://xy1.example.com/api/{database}?again={database}',
    );
  });
});
