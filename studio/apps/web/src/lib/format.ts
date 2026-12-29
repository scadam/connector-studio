import { type Cause, type Connection, STOPPED } from '@studio/core';
import type { CallTotal, Gateway } from './api.ts';

const DAY = 86_400_000;

/** "just now", "12 min ago", "3 h ago", "yesterday", then a date. */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '';
  const ms = now - Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  if (ms < 60_000) return 'just now';
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} min ago`;
  if (ms < DAY) return `${Math.floor(ms / 3_600_000)} h ago`;
  if (ms < 2 * DAY) return 'yesterday';
  if (ms < 7 * DAY) return `${Math.floor(ms / DAY)} days ago`;
  return day(iso);
}

/** A date without a time is that day everywhere, so it is taken as noon. */
export const day = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T12:00` : iso).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

export const time = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();

export { count } from '@studio/core';

export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** What the Studio saw last on a connection. A failure is for whoever just acted, so it is thrown. */
export function newest({ evidence: [last] }: Pick<Connection, 'evidence'>): string {
  if (last?.result === 'fail') throw new Error(last.title);
  return last?.title ?? '';
}

/** What is true of tools when none of them changes anything. */
export const onlyLooks = (tools: number) => (tools === 1 ? 'It only looks things up.' : 'They only look things up.');

/** Adds up the calls in a log, and those that were stopped, with the reasons from the most to the least common. */
export function tally(totals: CallTotal[]): { all: number; stopped: number; why: string } {
  const causes = new Map<Cause, number>();
  let all = 0;
  for (const t of totals) {
    all += t.count;
    if (t.cause) causes.set(t.cause, (causes.get(t.cause) ?? 0) + t.count);
  }
  const reasons = [...causes].sort((a, b) => b[1] - a[1]);
  return {
    all,
    stopped: reasons.reduce((n, [, k]) => n + k, 0),
    why: reasons.map(([cause, n]) => `${n.toLocaleString()} ${STOPPED[cause].short}`).join(', '),
  };
}

/** Nobody can look up Defender's rules, but a call that was stopped for its content proves that one is at work. */
export const ruleWorks = (totals: CallTotal[]) => totals.some((t) => t.cause === 'content');

/** "Azure AI Gateway", or API Management with its size as Azure calls it. */
export const gatewayLabel = ({ kind, tier }: Pick<Gateway, 'kind' | 'tier'>): string =>
  kind === 'ai-gateway' ? 'Azure AI Gateway' : `API Management ${tier.replace(/v2$/i, ' v2')}`.trim();

export const REGIONS: Record<string, string> = {
  australiaeast: 'Australia East',
  australiasoutheast: 'Australia Southeast',
  brazilsouth: 'Brazil South',
  brazilsoutheast: 'Brazil Southeast',
  canadacentral: 'Canada Central',
  canadaeast: 'Canada East',
  centralindia: 'Central India',
  centralus: 'Central US',
  eastasia: 'East Asia',
  eastus: 'East US',
  eastus2: 'East US 2',
  francecentral: 'France Central',
  francesouth: 'France South',
  germanynorth: 'Germany North',
  germanywestcentral: 'Germany West Central',
  italynorth: 'Italy North',
  japaneast: 'Japan East',
  japanwest: 'Japan West',
  koreacentral: 'Korea Central',
  koreasouth: 'Korea South',
  northcentralus: 'North Central US',
  northeurope: 'North Europe',
  norwayeast: 'Norway East',
  norwaywest: 'Norway West',
  southafricanorth: 'South Africa North',
  southafricawest: 'South Africa West',
  southcentralus: 'South Central US',
  southeastasia: 'Southeast Asia',
  southindia: 'South India',
  swedencentral: 'Sweden Central',
  switzerlandnorth: 'Switzerland North',
  switzerlandwest: 'Switzerland West',
  uaecentral: 'UAE Central',
  uaenorth: 'UAE North',
  uksouth: 'UK South',
  ukwest: 'UK West',
  westeurope: 'West Europe',
  westus: 'West US',
  westus2: 'West US 2',
  westus3: 'West US 3',
};

export const region = (value: string) => REGIONS[value.toLowerCase().replace(/\s/g, '')] ?? value;
