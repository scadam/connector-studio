import { lookup as dnsLookup } from 'node:dns';
import type { LookupFunction } from 'node:net';
import type { Fetch } from '@studio/core';
import ipaddr from 'ipaddr.js';
import { Agent, fetch as undiciFetch } from 'undici';

const MAX_REDIRECTS = 3;

/** True for addresses that only exist on the public internet. */
export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  const parsed = ipaddr.process(address);
  if (parsed.range() !== 'unicast') return false;
  // Azure's platform address looks public but belongs to the host this app runs on.
  return parsed.toString() !== '168.63.129.16';
}

const blocked = (host: string) =>
  Object.assign(new Error(`${host} is not a public internet address`), { code: 'PRIVATE_ADDRESS' });

/**
 * Checks the address at the moment of connecting, not before, so a name that changes between the two can't slip
 * through.
 */
const guardedLookup: LookupFunction = (host, options, callback) => {
  dnsLookup(host, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 0);
    const list = addresses as unknown as { address: string; family: number }[];
    if (!list.length || list.some((a) => !isPublicAddress(a.address))) return callback(blocked(host), '', 0);
    if (options.all) return (callback as unknown as (e: null, a: typeof list) => void)(null, list);
    callback(null, list[0]!.address, list[0]!.family);
  });
};

const agent = new Agent({
  connect: { lookup: guardedLookup, timeout: 10_000 },
  maxResponseSize: 8_000_000,
  headersTimeout: 20_000,
  bodyTimeout: 30_000,
});

function assertAllowed(url: string): URL {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') throw blocked(url);
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (ipaddr.isValid(host) && !isPublicAddress(host)) throw blocked(host);
  return parsed;
}

/**
 * fetch for addresses that people type in. It only speaks https to public addresses, re-checks every redirect, and
 * drops credentials when a redirect leaves the original site.
 */
export const safeFetch: Fetch = async (url, init) => {
  let target = assertAllowed(url);
  let headers = new Headers(init.headers as HeadersInit);
  for (let hop = 0; ; hop++) {
    const response = (await undiciFetch(target, {
      ...(init as object),
      headers: Object.fromEntries(headers),
      redirect: 'manual',
      dispatcher: agent,
    })) as unknown as Response;
    const location = response.headers.get('location');
    if (response.status < 300 || response.status > 399 || !location) return response;
    await response.body?.cancel();
    if (hop >= MAX_REDIRECTS) throw new Error('The server redirected too many times.');
    const next = assertAllowed(new URL(location, target).toString());
    if (next.origin !== target.origin) {
      headers = new Headers(headers);
      headers.delete('authorization');
      headers.delete('mcp-session-id');
    }
    target = next;
  }
};
