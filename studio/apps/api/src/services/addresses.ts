import { PUBLISHED, type PublishedAddresses } from '@studio/core';
import type { Arm } from './arm.ts';

const DAY = 86_400_000;
/** After a try that failed, the next one waits this long. */
const PAUSE = 600_000;

/** Reads one of Microsoft's lists, which are plain JSON. */
async function read(url: string): Promise<string[]> {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const list = (await response.json()) as unknown;
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
}

/** The addresses that Microsoft publishes for Copilot. They change rarely, so one look a day is enough for everybody. */
export class Addresses {
  private known: PublishedAddresses | null = null;
  private tried = 0;

  /** `azure` opens Azure in the name of whoever asks. Cowork's ranges are only there. */
  async today(subscription: string, region: string, azure: () => Promise<Arm>): Promise<PublishedAddresses | null> {
    const age = this.known ? Date.now() - Date.parse(this.known.at) : Infinity;
    const whole = this.known?.cowork || !subscription;
    if (this.known && age < DAY && (whole || Date.now() - this.tried < PAUSE)) return this.known;
    if (!this.known && Date.now() - this.tried < PAUSE) return null;
    this.tried = Date.now();
    const [copilot, europe, cowork] = await Promise.all([
      read(PUBLISHED.copilot.list).catch(() => null),
      read(PUBLISHED.copilot.europe).catch(() => null),
      subscription
        ? azure()
            .then((arm) => arm.serviceTag(subscription, region || 'eastus2', PUBLISHED.cowork.tag))
            .catch(() => null)
        : null,
    ]);
    if (!copilot) return this.known;
    this.known = { copilot, europe: europe ?? [], cowork, at: new Date().toISOString() };
    return this.known;
  }
}
