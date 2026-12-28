import { randomBytes } from 'node:crypto';
import { subscribe } from 'node:diagnostics_channel';
import type { TLSSocket } from 'node:tls';
import { type Fetch, hideSecrets, type Sent } from '@studio/core';

type Left = Pick<Sent, 'address' | 'tls' | 'certificate' | 'request'>;

/** Requests that someone wants to see, by trace ID, from just before they leave until they are answered. */
const watched = new Map<string, Left>();

// Node's HTTP client reports a request as it leaves: every header, with the ones it adds itself, and the connection.
subscribe('undici:client:sendHeaders', (message) => {
  const { headers, socket } = message as { headers: string; socket: Partial<TLSSocket> };
  const left = watched.get(/^traceparent: 00-([0-9a-f]{32})/im.exec(headers)?.[1] ?? '');
  if (!left) return;
  const { subject, issuer } = socket.getPeerCertificate?.() ?? {};
  left.address = socket.remoteAddress ?? '';
  left.tls = (socket.getProtocol?.() ?? '').replace('TLSv', 'TLS ');
  left.certificate = subject?.CN ? `${subject.CN}, issued by ${issuer?.O ?? issuer?.CN ?? 'an unnamed authority'}` : '';
  left.request = hideSecrets(
    headers.split(/\r?\n/).flatMap((line) => {
      const at = line.indexOf(': ', 1);
      return at < 0 ? [] : [[line.slice(0, at), line.slice(at + 2)] as const];
    }),
  );
});

/**
 * A fetch that remembers its last request, so a person can see what really left and what came back. Each request starts
 * a trace of its own, which is how its records in other logs are found.
 */
export function recorded(
  fetch: Fetch,
  extra: Record<string, string> = {},
): { fetch: Fetch; last: () => Promise<Sent | null> } {
  let last: Sent | null = null;
  let answer: Promise<string> = Promise.resolve('');
  return {
    async fetch(url, init) {
      const trace = randomBytes(16).toString('hex');
      const left: Left = { address: '', tls: '', certificate: '', request: [] };
      const headers = {
        ...(init.headers as Record<string, string>),
        ...extra,
        'user-agent': 'connector-studio',
        traceparent: `00-${trace}-${randomBytes(8).toString('hex')}-01`,
      };
      const started = performance.now();
      const note = (response?: Response) => {
        last = {
          trace,
          url,
          ...left,
          body: typeof init.body === 'string' ? init.body : '',
          status: response?.status ?? 0,
          response: hideSecrets(response?.headers ?? []),
          answer: '',
          ms: Math.round(performance.now() - started),
        };
      };
      watched.set(trace, left);
      try {
        const response = await fetch(url, { ...init, headers });
        note(response);
        answer = response
          .clone()
          .text()
          .catch(() => '');
        return response;
      } catch (error) {
        note();
        throw error;
      } finally {
        watched.delete(trace);
      }
    },
    async last() {
      // A server may keep a stream open after its answer, so this doesn't wait for the end of one.
      const text = await Promise.race([answer, new Promise<string>((r) => setTimeout(r, 1500, ''))]);
      return last && { ...last, answer: text.slice(0, 20_000) };
    },
  };
}
