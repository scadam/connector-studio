import { describe, expect, it } from 'vitest';
import { AzureError } from '../../../packages/microsoft/src/index.ts';
import type { Azure } from '../src/azure.ts';
import { connect, retract } from '../src/cowork.ts';
import { groupId } from '../src/deploy.ts';
import { DEFAULT_CHOICE } from '../src/home.ts';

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
