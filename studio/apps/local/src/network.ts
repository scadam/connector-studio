import type { NetworkTest } from '@studio/core';
import type { Azure } from './azure.ts';
import { pause, readJson, SetupError } from './shell.ts';

const POWER_PLATFORM = 'https://api.powerplatform.com/.default';
const VERSION = '2026-02-01';
/** Microsoft starts the containers in the subnet only when somebody needs them, which takes a minute or two. */
const PATIENCE = 6 * 60_000;
/** About one answer in four says that the subnet isn't known, although it is. Six of those in a row are no accident. */
const DOUBTS = 6;

export interface NetworkTarget {
  /** Cowork's own environment, and the Azure region it runs in. */
  environmentId: string;
  region: string;
  /** Name of the system that it should reach. */
  host: string;
}

interface Names {
  success: boolean;
  ipAddresses: string[] | null;
  dnsServers: string[] | null;
  containerIpAddress: string | null;
}
interface Connects {
  tcpSuccess: boolean;
  containerIpAddress: string | null;
}
interface Protects {
  certificate: { issuer: string } | null;
  sslWithCRL: { protocols: string; success: boolean; sslErrors: string } | null;
}

/**
 * Runs Microsoft's own network test. It starts where a tool call would: in Cowork's environment, from the subnet that
 * the customer delegated. It finds the system by name, connects to it and looks at its certificate. No tool runs.
 */
export async function testNetwork(azure: Azure, { environmentId, region, host }: NetworkTarget): Promise<NetworkTest> {
  // The token may go to Microsoft's own address only, so nothing else may end up in it.
  if (!/^[0-9a-f-]{36}$/i.test(environmentId) || !/^[a-z0-9]+$/i.test(region)) {
    throw new SetupError("The Studio doesn't know Cowork's environment.", 'Run setup again.');
  }
  const id = environmentId.replaceAll('-', '').toLowerCase();
  const base = `https://${id.slice(0, -2)}.${id.slice(-2)}.environment.api.powerplatform.com/plex`;
  const until = Date.now() + PATIENCE;

  const ask = async <T>(path: string, body: object): Promise<T> => {
    for (let doubts = 0; ;) {
      const response = await fetch(`${base}/${path}?api-version=${VERSION}&region=${region}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${await azure.token(POWER_PLATFORM)}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(90_000),
      }).catch(() => null);
      const text = (await response?.text()) ?? '';
      const answer = response?.ok ? readJson<T>(text) : null;
      if (answer) return answer;
      if (response?.status === 401 || response?.status === 403) {
        throw new SetupError(
          "This account may not run Microsoft's network test.",
          'Use a Power Platform administrator.',
        );
      }
      if (response?.status === 404 && ++doubts === DOUBTS) {
        throw new SetupError(
          "Cowork's environment isn't in your network yet. After joining, that can take 30 minutes.",
        );
      }
      if (Date.now() > until) {
        throw new SetupError(
          `Microsoft's network test didn't answer. ${text.trim().slice(0, 200)}`,
          'Try again later.',
        );
      }
      await pause(response?.status === 404 ? 500 : 8000);
    }
  };

  const names = await ask<Names>('resolveDns', { HostName: host });
  const test: NetworkTest = {
    at: new Date().toISOString(),
    region,
    from: names.containerIpAddress ?? '',
    // The service puts them in quotation marks.
    nameServers: (names.dnsServers ?? []).map((s) => s.replaceAll('"', '')),
    found: names.ipAddresses ?? [],
    connected: false,
    tls: '',
    issuer: '',
    problem: '',
  };
  if (!names.success || !test.found.length) return { ...test, problem: `Your network doesn't know the name ${host}.` };

  const target = { Destination: host, Port: '443' };
  const connects = await ask<Connects>('testConnection', target);
  // Several containers share the work, so a later question can come from another address.
  test.from = connects.containerIpAddress ?? test.from;
  if (!connects.tcpSuccess) {
    return { ...test, problem: `Nothing answered at ${test.found[0]}. A firewall or a network rule may stop it.` };
  }
  test.connected = true;

  const { certificate, sslWithCRL: tls } = await ask<Protects>('testTLSConnection', target);
  test.tls = (tls?.protocols ?? '').replace(/^Tls(\d)(\d)?$/, (_, major, minor) => `TLS ${major}.${minor ?? 0}`);
  test.issuer = certificate?.issuer ?? '';
  if (!tls?.success) test.problem = `Its certificate isn't accepted: ${tls?.sslErrors ?? 'no certificate'}.`;
  return test;
}
