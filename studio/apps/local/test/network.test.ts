import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Azure } from '../src/azure.ts';
import { AzureError } from '../src/azure.ts';
import { connect, retract } from '../src/cowork.ts';
import { groupId } from '../src/deploy.ts';
import { DEFAULT_CHOICE } from '../src/home.ts';
import { testNetwork } from '../src/network.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Microsoft's network test", () => {
  const azure = { token: async () => 'token' } as unknown as Azure;
  const target = {
    environmentId: '00000000-1111-2222-3333-4444555566cc',
    region: 'westus',
    host: 'hr.internal.contoso.com',
  };
  const names = {
    success: true,
    ipAddresses: ['10.50.1.12'],
    dnsServers: ['"168.63.129.16"'],
    containerIpAddress: '10.52.0.6',
  };
  const connects = { tcpSuccess: true, containerIpAddress: '10.52.0.7' };
  const protects = {
    certificate: { issuer: 'CN=Contoso CA' },
    sslWithCRL: { protocols: 'Tls13', success: true, sslErrors: 'None' },
  };
  const unknown = () => new Response('Subnet information not found.', { status: 404 });

  /** Runs the test against a list of answers, without the waiting. */
  async function run(answers: (object | (() => Response))[]) {
    vi.useFakeTimers();
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url);
      const next = answers.shift() ?? unknown;
      return typeof next === 'function' ? next() : Response.json(next);
    });
    const done = testNetwork(azure, target).catch((error: Error) => error.message);
    await vi.runAllTimersAsync();
    return { result: await done, asked };
  }

  it('starts in the environment itself, and reports the address it had in the network', async () => {
    const { result, asked } = await run([names, connects, protects]);
    expect(result).toMatchObject({
      from: '10.52.0.7',
      found: ['10.50.1.12'],
      nameServers: ['168.63.129.16'],
      connected: true,
      tls: 'TLS 1.3',
      problem: '',
    });
    expect(asked[0]).toBe(
      'https://000000001111222233334444555566.cc.environment.api.powerplatform.com/plex/resolveDns?api-version=2026-02-01&region=westus',
    );
  });

  it("doesn't believe a single false alarm, or a container that is still starting", async () => {
    const starting = () => new Response('Container Allocation Successful. Please re-try.', { status: 503 });
    const { result } = await run([starting, unknown, unknown, names, unknown, connects, protects]);
    expect(result).toMatchObject({ connected: true, problem: '' });
  });

  it('concludes that the environment is outside only after six refusals in a row', async () => {
    const { result, asked } = await run([]);
    expect(result).toContain("isn't in your network yet");
    expect(asked).toHaveLength(6);
  });

  it('says which step failed', async () => {
    const lost = await run([{ ...names, success: false, ipAddresses: null }]);
    expect(lost.result).toMatchObject({ connected: false, problem: expect.stringContaining("doesn't know the name") });
    const blocked = await run([names, { ...connects, tcpSuccess: false }]);
    expect(blocked.result).toMatchObject({ connected: false, problem: expect.stringContaining('Nothing answered') });
  });

  it('never sends its token to an address made from something other than an environment', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const wrong = { ...target, environmentId: 'evil.example/#' };
    await expect(testNetwork(azure, wrong)).rejects.toThrow("doesn't know Cowork's environment");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('a network that somebody else owns', () => {
  const choice = { ...DEFAULT_CHOICE, subscriptionId: 's1' };
  const theirs = '/subscriptions/s1/resourceGroups/other/providers/Microsoft.Network/virtualNetworks/vnet-theirs';
  const ours = `${groupId(choice)}/providers/Microsoft.Network/virtualNetworks/vnet-studio-abc123`;
  const policy = '/subscriptions/s1/resourceGroups/other/providers/Microsoft.PowerPlatform/enterprisePolicies/ep';

  /** Just enough of Azure to see what setup would change. */
  function fakeAzure() {
    const written: { method: string; path: string; body: Record<string, unknown> }[] = [];
    const arm = async (method: string, path: string, body?: { properties: Record<string, unknown> }) => {
      if (method !== 'GET') {
        written.push({ method, path, body: body?.properties ?? {} });
        return {};
      }
      if (path === policy) {
        return {
          properties: { networkInjection: { virtualNetworks: [{ id: theirs, subnet: { name: 'snet-cowork' } }] } },
        };
      }
      if (path === theirs) {
        const subnets = [{ name: 'snet-cowork', properties: { addressPrefix: '10.41.0.0/24' } }];
        return { properties: { addressSpace: { addressPrefixes: ['10.41.0.0/16'] }, subnets } };
      }
      if (path === ours) {
        const peer = (id: string) => ({ name: 'x', properties: { remoteVirtualNetwork: { id } } });
        return { properties: { virtualNetworkPeerings: [peer(theirs), peer(`${groupId(choice)}/own`)] } };
      }
      if (path.includes('enterprisePolicies')) throw new AzureError(404, 'ResourceNotFound', 'Not found');
      return { properties: { provisioningState: 'Succeeded' } };
    };
    const find = async (work: Promise<unknown>) => work.catch(() => null);
    return { azure: { arm, find } as unknown as Azure, written };
  }

  it('is connected both ways, and may reach the private system only', async () => {
    const { azure, written } = fakeAzure();
    await connect(azure, choice, 'abc123', policy, 'internal.example');
    const names = written.map((w) => w.path.split('/').slice(-2).join('/'));
    expect(names).toEqual([
      'securityRules/cowork-to-the-private-system',
      'securityRules/cowork-to-nothing-else',
      'virtualNetworkPeerings/vnet-theirs',
      'virtualNetworkPeerings/vnet-studio-abc123',
      'virtualNetworkLinks/vnet-theirs',
    ]);
    expect(written[0]?.body).toMatchObject({ access: 'Allow', sourceAddressPrefixes: ['10.41.0.0/24'] });
    expect(written[1]?.body).toMatchObject({ access: 'Deny', sourceAddressPrefixes: ['10.41.0.0/16'] });
    // Nothing that existed before is replaced or removed.
    expect(written.every((w) => w.method === 'PUT')).toBe(true);
  });

  it('gets its half of the connection removed again, and keeps its policy', async () => {
    const { azure, written } = fakeAzure();
    await retract(azure, choice, 'abc123', () => undefined);
    expect(written).toEqual([
      { method: 'DELETE', path: `${theirs}/virtualNetworkPeerings/vnet-studio-abc123`, body: {} },
    ]);
  });
});
