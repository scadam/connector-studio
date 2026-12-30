/*
 * Where the calls of Copilot come from. Microsoft publishes those addresses, so a firewall or a gateway can let in
 * Copilot and nobody else. That adds to the sign-in and never replaces it.
 */

export type Publisher = 'copilot' | 'cowork';

export const PUBLISHED = {
  copilot: {
    name: 'Copilot Chat',
    what: 'A list of single addresses, for its calls to MCP servers. There is a shorter list for the European Union.',
    changes: 'Microsoft announces a change seven days before.',
    list: 'https://learn.microsoft.com/en-us/microsoft-365/copilot/connectors/media/federated-connectors/static-egress-ip-addresses.json',
    europe:
      'https://learn.microsoft.com/en-us/microsoft-365/copilot/connectors/media/federated-connectors/static-egress-ip-addresses-eu.json',
    docs: 'https://learn.microsoft.com/en-us/microsoft-365/copilot/connectors/federated-connectors-network-requirements',
  },
  cowork: {
    name: 'Copilot Cowork',
    what: 'A service tag of Azure, which stands for all of its ranges. Azure Firewall and network security groups know it by its name.',
    changes: 'It changes every week. Whoever uses the tag itself gets that without doing anything.',
    tag: 'PowerPlatformInfra',
    docs: 'https://learn.microsoft.com/en-us/copilot/cowork/cowork-network-endpoints',
  },
} as const;

/** The lists as Microsoft publishes them today. */
export interface PublishedAddresses {
  copilot: string[];
  europe: string[];
  /** Null when Azure didn't say, for example because nobody may ask it. */
  cowork: { ranges: string[]; version: string } | null;
  /** When they were read. */
  at: string;
}

export const WHOSE: Record<Publisher, string> = {
  copilot: 'Published by Microsoft for Copilot',
  cowork: 'Published by Microsoft for Cowork',
};

const number = (address: string): number | null => {
  const parts = address.split('.');
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) < 256)) return null;
  return parts.reduce((sum, p) => sum * 256 + Number(p), 0);
};

/** The first and the last address of a range such as 10.1.0.0/24. A single address is a range of one. */
export function boundsOf(range: string): [string, string] | null {
  const [address = '', bits = '32'] = range.split('/');
  const from = number(address);
  if (from === null || !/^\d{1,2}$/.test(bits) || Number(bits) > 32) return null;
  const size = 2 ** (32 - Number(bits));
  const first = Math.floor(from / size) * size;
  const text = (n: number) => [24, 16, 8, 0].map((shift) => Math.floor(n / 2 ** shift) % 256).join('.');
  return [text(first), text(first + size - 1)];
}

const holds = (range: string, address: number): boolean => {
  const bounds = boundsOf(range);
  return bounds !== null && number(bounds[0])! <= address && address <= number(bounds[1])!;
};

/** Which part of Copilot an address belongs to. Empty for every other address, and for one that nobody can read. */
export function whoseAddress(address: string, lists: PublishedAddresses | null): Publisher | '' {
  const wanted = number(address);
  if (wanted === null || !lists) return '';
  if (lists.copilot.some((r) => holds(r, wanted))) return 'copilot';
  return lists.cowork?.ranges.some((r) => holds(r, wanted)) ? 'cowork' : '';
}

/** Rules that let in only these addresses, to paste where they belong. IPv6 is left out, because not every place takes it. */
export const letIn = {
  'API Management': (ranges: string[], also: string[] = []): string =>
    [
      '<ip-filter action="allow">',
      ...[...ranges, ...also].flatMap((r) => {
        const bounds = boundsOf(r);
        if (!bounds) return [];
        return bounds[0] === bounds[1]
          ? [`  <address>${bounds[0]}</address>`]
          : [`  <address-range from="${bounds[0]}" to="${bounds[1]}" />`];
      }),
      '</ip-filter>',
    ].join('\n'),
  Kong: (ranges: string[], also: string[] = []): string =>
    [
      'plugins:',
      '  - name: ip-restriction',
      '    config:',
      '      allow:',
      ...[...ranges, ...also].filter(boundsOf).map((r) => `        - ${r}`),
    ].join('\n'),
  'Azure Container Apps': (ranges: string[], also: string[] = []): string =>
    [
      '# In PowerShell or Azure Cloud Shell. Enter your own names for the group and the app.',
      '$rule = @{ group = "my-group"; app = "my-app"; n = 0 }',
      'foreach ($address in @(',
      ...[...ranges, ...also].filter(boundsOf).map((r) => `  "${r.includes('/') ? r : `${r}/32`}"`),
      ')) {',
      '  $rule.n++',
      '  az containerapp ingress access-restriction set -g $rule.group -n $rule.app `',
      '    --rule-name "copilot-$($rule.n)" --action Allow --ip-address $address',
      '}',
    ].join('\n'),
};
