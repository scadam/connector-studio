import { describe, expect, it } from 'vitest';
import {
  asGuid,
  boundsOf,
  differencesOf,
  inPlainWords,
  isAbout,
  letIn,
  type PurviewRecord,
  recordsAbout,
  reportsItself,
  sightsOf,
  SIGHTS,
  toolIn,
  whoseAddress,
} from '../src/index.ts';
import { apigee, connection, EXPENSES } from './fixtures.ts';

const record = (operation: string, server: string, tool = 'find_records'): PurviewRecord => ({
  id: `${operation} ${server}`,
  at: '2026-12-30T11:19:06Z',
  person: 'adele@contoso.com',
  operation,
  tools: [{ server, tool }],
  conversation: '',
  error: '',
});

describe('what the portals have about a connection', () => {
  const { system } = connection();
  const wiqd = { path: 'managed', system: { ...system, url: 'https://demo.contoso.com/crm/mcp' } } as const;
  const has = (o: Parameters<typeof connection>[0]) => {
    const sights = sightsOf(connection(o));
    return SIGHTS.map((id) => sights[id].has).join(' ');
  };

  it('differs from route to route', () => {
    expect(has({})).toBe('yes partly yes yes yes yes yes partly');
    expect(has({ path: 'direct' })).toBe('yes partly yes no yes no yes partly');
    expect(has(wiqd)).toBe('yes partly yes no yes no yes partly');
    expect(has({ path: 'managed', system: { ...system, url: EXPENSES } })).toBe('yes yes yes yes yes yes yes partly');
  });

  it('has each call everywhere when the system reports it by itself', () => {
    expect(sightsOf(connection({ ...wiqd, demo: 'crm' })).calls).toMatchObject({
      has: 'yes',
      text: 'The system reports them',
    });
    // At a gateway that records them anyway, nothing changes.
    expect(sightsOf(connection({ demo: 'crm' })).calls.text).toBe('Recorded');
    const [, purview] = differencesOf(connection({ ...wiqd, demo: 'crm' }));
    expect(purview).toEqual({
      portal: 'purview',
      good: true,
      text: 'Purview has each call, because the system reports it',
    });
    expect(differencesOf(connection(wiqd))[1]).toMatchObject({ good: false });
  });

  it('knows which systems report by themselves', () => {
    const at = (url: string, demo = '') => reportsItself(connection({ demo, system: { ...system, url } }));
    expect(at('https://ca-contoso-hr-and-crm-private.example.azurecontainerapps.io/mcp')).toBe(true);
    expect(at('https://demo.contoso.com/crm/mcp', 'crm')).toBe(true);
    expect(at('https://learn.microsoft.com/api/mcp')).toBe(false);
  });
});

describe('records in Purview', () => {
  const crm = 'https://demo.contoso.com/crm/mcp';
  const direct = connection({
    path: 'direct',
    gateway: null,
    displayName: 'CRM',
    system: { ...connection().system, url: crm },
  });

  it('belong to the connection that they name', () => {
    const all = [
      record('CopilotInteraction', 'contoso-hr-and-crm', 'contoso_find_records'),
      record('ExecuteToolByGateway', 'contoso-hr-and-crm', 'contoso_find_records'),
      record('ConnectedAIAppInteraction', crm),
      record('CopilotInteraction', 'something-else'),
    ];
    const mine = recordsAbout(connection(), all);
    expect([mine.questions.length, mine.calls.length]).toEqual([1, 1]);
    expect(toolIn(connection(), all[0]!)).toBe('find_records');
    expect(recordsAbout(direct, all)).toEqual({ questions: [], calls: [all[2]] });
    expect(toolIn(direct, all[2]!)).toBe('find_records');
  });

  it('are found behind the gateway of another vendor, by the path of the system', () => {
    const kong = { kind: 'other', product: 'kong' } as const;
    const behind = { ...connection().system, url: 'https://kong.contoso.com/crm/mcp' };
    expect(isAbout(connection({ gateway: kong, system: behind }), record('ConnectedAIAppInteraction', crm))).toBe(true);
    const other = { ...behind, url: 'https://kong.contoso.com/erp/mcp' };
    expect(isAbout(connection({ gateway: apigee, system: other }), record('ConnectedAIAppInteraction', crm))).toBe(
      false,
    );
  });

  it('read like plain words, with the name that Purview has for each', () => {
    const page = (n: number) => ({
      name: `CopilotEventData.AccessedResources.${n}.SiteUrl`,
      value: `https://contoso.com/${n}`,
    });
    const tool = (n: number, name: string, value: string) => ({
      name: `CopilotEventData.AISystemPlugin.${n}.${name}`,
      value,
    });
    const id = '11111111-2222-4333-8444-555555555555';
    const plain = inPlainWords([
      { name: 'UserId', value: 'adele@contoso.com' },
      tool(0, 'Name', 'BuiltIn'),
      tool(1, 'Id', `${id}.get_supplier_invoice`),
      tool(1, 'Name', 'FederatedConnector_SAP S/4HANA'),
      { name: 'CopilotEventData.AppHost', value: 'cowork' },
      ...[0, 1, 2, 3, 4].map(page),
      { name: 'RecordType', value: '261' },
    ]);
    expect(plain.map((p) => [p.say, p.value])).toEqual([
      ['Who', 'adele@contoso.com'],
      ['Which system', 'SAP S/4HANA'],
      ['Which tool', 'get_supplier_invoice'],
      ['Where somebody asked', 'Copilot Cowork'],
      ...[0, 1, 2].map((n) => ['At which address', page(n).value]),
    ]);
    // Cowork writes both into one field, and a system that reports itself writes the same tool twice.
    expect(inPlainWords([tool(0, 'Name', 'mcp__crm__find_records')])[0]!.value).toBe('find_records, of crm');
    expect(inPlainWords([tool(0, 'Id', 'get_leave'), tool(0, 'Name', 'Get leave')])).toHaveLength(1);
  });

  it('carry the number of the trace', () => {
    expect(asGuid('0123456789abcdef0123456789abcdef')).toBe('01234567-89ab-cdef-0123-456789abcdef');
    expect(asGuid('no trace')).toBe('');
  });
});

describe('published addresses', () => {
  const lists = {
    copilot: ['48.202.86.134', '20.45.151.118'],
    europe: [],
    cowork: { ranges: ['4.145.74.52/30', '2603:1000::/40'], version: '1' },
    at: '',
  };

  it('say which part of Copilot called', () => {
    const whose = ['48.202.86.134', '4.145.74.55', '4.145.74.56', '10.0.0.1', '', '2603:1000::1'].map((a) =>
      whoseAddress(a, lists),
    );
    expect(whose).toEqual(['copilot', 'cowork', '', '', '', '']);
    expect(whoseAddress('48.202.86.134', null)).toBe('');
  });

  it('become rules for a gateway, without what it can’t take', () => {
    expect(boundsOf('4.145.74.54/30')).toEqual(['4.145.74.52', '4.145.74.55']);
    expect([boundsOf('4.145.74.300'), boundsOf('2603:1000::/40'), boundsOf('4.1.1.1/40')]).toEqual([null, null, null]);
    expect(letIn['API Management']([...lists.copilot.slice(0, 1), ...lists.cowork.ranges], ['192.0.2.1'])).toBe(
      [
        '<ip-filter action="allow">',
        '  <address>48.202.86.134</address>',
        '  <address-range from="4.145.74.52" to="4.145.74.55" />',
        '  <address>192.0.2.1</address>',
        '</ip-filter>',
      ].join('\n'),
    );
    expect(letIn['Azure Container Apps'](lists.copilot.slice(0, 1))).toContain('  "48.202.86.134/32"\n');
  });
});
