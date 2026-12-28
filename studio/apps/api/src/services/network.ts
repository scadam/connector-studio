import { promises as dns } from 'node:dns';
import type { Subnet } from '@studio/core';
import ipaddr from 'ipaddr.js';

/** The addresses that this app's own network gives for a name. In a virtual network that includes private names. */
export const addressesOf = (host: string): Promise<string[]> => dns.resolve4(host).catch(() => []);

/**
 * Whether the internet knows a name. The domain's public name servers are asked directly, because the answer that this
 * app gets from its own network may come from a private zone. Null when nobody answered.
 */
export async function isOnInternet(host: string): Promise<boolean | null> {
  const parts = host.split('.');
  for (let i = 1; i < parts.length - 1; i++) {
    const servers = await dns.resolveNs(parts.slice(i).join('.')).catch(() => []);
    for (const server of servers.slice(0, 2)) {
      const [address] = await addressesOf(server);
      if (!address) continue;
      const outside = new dns.Resolver({ timeout: 2500, tries: 1 });
      outside.setServers([address]);
      try {
        await outside.resolve4(host);
        return true;
      } catch (error) {
        const { code } = error as { code?: string };
        if (code === 'ENOTFOUND') return false;
        // The name exists, but as a pointer to another one.
        if (code === 'ENODATA') return (await outside.resolveCname(host).catch(() => [])).length > 0;
      }
    }
  }
  return null;
}

/** The subnet that an address belongs to. */
export function subnetOf(address: string, subnets: Subnet[]): Subnet | null {
  if (!ipaddr.isValid(address)) return null;
  const parsed = ipaddr.process(address);
  const inside = ({ range }: Subnet) => {
    if (!ipaddr.isValidCIDR(range)) return false;
    const [network, bits] = ipaddr.parseCIDR(range);
    return network.kind() === parsed.kind() && parsed.match(network, bits);
  };
  return subnets.find(inside) ?? null;
}
