import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join } from 'node:path';
import { STUDIO } from './home.ts';
import { messageOf } from './shell.ts';
import type { Setup } from './setup.ts';

const WEB = join(STUDIO, 'apps/local/web');
const STYLES = join(STUDIO, 'apps/web/src/styles');

/** Only these files are ever served. */
const FILES: Record<string, string> = {
  '/': join(WEB, 'index.html'),
  '/setup.css': join(WEB, 'setup.css'),
  '/setup.js': join(WEB, 'setup.js'),
  '/icons.js': join(WEB, 'icons.js'),
  '/theme.css': join(STYLES, 'theme.css'),
  '/ui.css': join(STYLES, 'ui.css'),
  '/favicon.svg': join(STUDIO, 'apps/web/public/favicon.svg'),
};
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};

type Body = Record<string, unknown>;
const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 300) : '');

/** Long work starts here and carries on by itself. The page follows it by reading the state. */
export function actions(setup: Setup): Record<string, (body: Body) => unknown> {
  return {
    check: () => setup.check(),
    'look-around': () => setup.lookAround(),
    install: () => setup.install(),
    terms: () => setup.acceptTerms(),
    skip: () => setup.skipWiqd(),
    'sign-in': (b) => setup.signInAzure(text(b.tenant)),
    'sign-in-wiqd': () => setup.signInWiqd(),
    'sign-out': () => setup.signOut(),
    choose: (b) =>
      setup.choose({
        ...(typeof b.subscriptionId === 'string' ? { subscriptionId: text(b.subscriptionId) } : {}),
        ...(typeof b.region === 'string' ? { region: text(b.region) } : {}),
        ...(typeof b.resourceGroup === 'string' ? { resourceGroup: text(b.resourceGroup).trim() } : {}),
        ...(typeof b.privateSystem === 'boolean' ? { privateSystem: b.privateSystem } : {}),
        ...(typeof b.extended === 'boolean' ? { extended: b.extended } : {}),
        ...(typeof b.apiManagement === 'boolean' ? { apiManagement: b.apiManagement } : {}),
        ...(typeof b.managed === 'boolean' ? { managed: b.managed } : {}),
        ...(typeof b.standard === 'boolean' ? { standard: b.standard } : {}),
      }),
    build: () => setup.build(),
    reconsider: () => setup.reconsider(),
    settle: () => setup.settle(),
    open: () => setup.openStudio(),
    remove: (b) => setup.remove(text(b.confirmation)),
  };
}

/**
 * A web server for this PC only. It can sign in, create and delete things, so every request must come from the page that
 * setup opened: the right host name, the right origin and a secret that changes with every start.
 */
export async function serve(setup: Setup, port: number): Promise<{ server: Server; port: number; secret: string }> {
  const secret = randomBytes(32).toString('base64url');
  const run = actions(setup);

  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      send(response, 500, { message: messageOf(error) });
    });
  });

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const { port: own } = server.address() as AddressInfo;
    const hosts = [`127.0.0.1:${own}`, `localhost:${own}`];
    const { host = '', origin } = request.headers;
    if (!hosts.includes(host) || (origin && !hosts.some((h) => origin === `http://${h}`))) {
      return send(response, 403, { message: 'This page only works on this PC.' });
    }
    const path = (request.url ?? '/').split('?')[0] ?? '/';

    if (request.method === 'GET' && FILES[path]) {
      response.writeHead(200, {
        'content-type': TYPES[extname(FILES[path])] ?? 'text/plain',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'content-security-policy':
          "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      });
      response.end(readFileSync(FILES[path]));
      return;
    }

    const given = Buffer.from(String(request.headers['x-setup-secret'] ?? ''));
    const wanted = Buffer.from(secret);
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
      return send(response, 401, { message: 'Open setup again from the start file.' });
    }
    if (request.method === 'GET' && path === '/api/state') return send(response, 200, setup.snapshot());

    const action = run[path.replace('/api/', '')];
    if (request.method !== 'POST' || !path.startsWith('/api/') || !action) {
      return send(response, 404, { message: 'There is nothing here.' });
    }
    void Promise.resolve(action(await readBody(request))).catch(() => undefined);
    return send(response, 200, setup.snapshot());
  }

  const listen = (wanted: number) =>
    new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(wanted, '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });
  // Another program may be using the usual port.
  await listen(port).catch(() => listen(0));
  return { server, port: (server.address() as AddressInfo).port, secret };
}

async function readBody(request: IncomingMessage): Promise<Body> {
  let body = '';
  for await (const part of request.setEncoding('utf8')) {
    body += part as string;
    if (body.length > 10_000) throw new Error('That is too much text.');
  }
  return body ? (JSON.parse(body) as Body) : {};
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
}
