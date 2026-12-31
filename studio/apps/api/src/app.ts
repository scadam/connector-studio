import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import {
  azureGateway,
  compileApim,
  compileToolServer,
  ConnectionInput,
  count,
  discoverOpenApi,
  HttpsUrl,
  introduction,
  INTRODUCTION,
  isAgent365,
  isPublished,
  NotReadyError,
  offWhereRefused,
  PATHS,
  Piece,
  PluginInput,
  redact,
  riskPack,
  Rules,
  type Tool,
  VENDORS,
  Visit,
  WorkspaceInput,
} from '@studio/core';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { z, ZodError } from 'zod';
import type { Auth, Right, User } from './auth.ts';
import { apimOptions, type Cloud } from './cloud.ts';
import type { Config } from './config.ts';
import { Connections } from './connections.ts';
import { demoBehind, Demos } from './demos.ts';
import { Plugins } from './plugins.ts';
import { forbidden, Problem } from './problem.ts';
import type { ToolCall } from './services/signals.ts';
import type { Store } from './store.ts';
import { Signing } from './work/signing.ts';
import type { Vault } from './work/vault.ts';
import { Worker } from './work/worker.ts';
import { person, Workbench } from './workbench.ts';
import { Workspaces } from './workspaces.ts';

declare module 'fastify' {
  interface FastifyRequest {
    user: User;
  }
}

export interface AppDeps {
  config: Config;
  store: Store;
  auth: Auth;
  cloud: Cloud;
  vault: Vault;
  /** Does the work that is longer than a request. Sample mode only pretends to. */
  worker?: (parts: Parts) => Doer;
  logger?: boolean;
}

/** What a worker works with. */
export type Parts = ConstructorParameters<typeof Worker>[0];
export type Doer = Pick<Worker, 'watch' | 'stop'>;

const LOOK_AGAIN = 15 * 60_000;
const Id = z.object({ id: z.uuid() });
const Comment = z.object({ comment: z.string().max(1000).default('') });
const Secret = z.object({ secret: z.string().max(4000).default('') }).prefault({});
/** What a person may have to add before a system shows its tools. */
const Look = z.object({ secret: z.string().max(4000).default(''), visit: Visit.optional() });
const Hours = z.object({ hours: z.coerce.number().int().min(1).max(720).default(24) });
const Query = z.object({ q: z.string().max(200).default('') });
/** Where people reach this Studio. A supplier sends them back there after a sign-in. */
const originOf = (request: FastifyRequest) => `${request.protocol}://${request.host}`;
/** The workspace that a person looks at. What they make goes into it. */
const workspaceOf = (request: FastifyRequest) =>
  z
    .union([z.literal(''), z.uuid()])
    .default('')
    .parse(request.headers['x-workspace']);

export async function buildApp({
  config,
  store,
  auth,
  cloud,
  vault,
  worker = (parts) => new Worker(parts),
  logger = false,
}: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: logger
      ? { level: 'info', redact: ['req.headers.authorization', 'req.headers["x-system-token"]', 'req.headers.cookie'] }
      : false,
    bodyLimit: 3_000_000,
    trustProxy: true,
    requestTimeout: 280_000,
  });
  const bench = new Workbench(store);
  const connections = new Connections(store, cloud, bench, config.coworkEnvironmentId, (system) =>
    demoBehind(config, system),
  );
  const signing = new Signing(config, store, vault);
  const plugins = new Plugins(store, cloud, bench, connections, config, signing);
  const work = worker({ config, store, auth, bench, plugins, connections, signing });
  const demos = new Demos(config, cloud, bench, connections);
  const workspaces = new Workspaces(store, bench);

  let unwatch = () => undefined as void;
  app.addHook('onReady', async () => void (unwatch = work.watch()));
  app.addHook('onClose', async () => {
    unwatch();
    await work.stop();
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        connectSrc: ["'self'", 'https://login.microsoftonline.com'],
        frameSrc: ['https://login.microsoftonline.com'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'self'"],
        baseUri: ["'none'"],
      },
    },
    // Sign-in windows need to tell this page when they finish.
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  });
  await app.register(rateLimit, { max: 600, timeWindow: '1 minute' });

  app.decorateRequest('user', null as unknown as User);

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof Problem) {
      return reply.status(error.status).send({ error: error.code, message: error.message, ...error.extra });
    }
    if (error instanceof ZodError) {
      const first = error.issues[0];
      const where = first?.path.length ? ` (${first.path.join(' > ')})` : '';
      return reply.status(400).send({ error: 'invalid', message: `${first?.message ?? 'Check your entry.'}${where}` });
    }
    if (error instanceof NotReadyError) return reply.status(400).send({ error: 'invalid', message: error.message });
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status < 500) return reply.status(status).send({ error: 'request', message: (error as Error).message });
    request.log.error(error);
    return reply.status(500).send({ error: 'unexpected', message: 'Something went wrong in the Studio. Try again.' });
  });

  /** When somebody last asked Azure about the gateways. */
  let looked = 0;
  /** The gateways as Azure has them now. The connections take over which of them Agent 365 knows. */
  const look = async (user: User) => {
    looked = Date.now();
    const found = await cloud.gateways(user);
    const known = found.flatMap((g) => (typeof g.registered === 'boolean' ? [[g.id, g.registered] as const] : []));
    await connections.know(new Map(known));
    return found;
  };

  app.get('/healthz', async () => ({ ok: true, version: config.version }));

  // Anyone can read this, so it holds only what signing in needs.
  app.get('/api/config', async () => ({
    mode: config.mode,
    version: config.version,
    tenantId: config.tenantId,
    clientId: config.clientId,
  }));

  // Some suppliers look up here who the Studio is, before they let it sign anybody in.
  app.get(INTRODUCTION, async (request) => {
    const origin = originOf(request);
    return { client_id: `${origin}${INTRODUCTION}`, client_uri: origin, ...introduction(origin) };
  });

  await app.register(
    async (api) => {
      // A page that was opened before an update sees by this that it is out of date.
      api.addHook('onRequest', async (_, reply) => void reply.header('x-studio-version', config.version));
      api.addHook('onRequest', async (request) => {
        request.user = { ...(await auth.verify(request.headers.authorization)), origin: originOf(request) };
      });
      const need = (right: Right) => async (request: FastifyRequest) => {
        if (request.user.rights.includes(right)) return;
        const what = { view: 'see this', build: 'make changes', approve: 'approve', admin: 'change settings' }[right];
        throw forbidden(`Your role doesn't let you ${what}. Ask a Studio administrator.`);
      };
      const build = { preHandler: need('build') };
      const approve = { preHandler: need('approve') };
      const admin = { preHandler: need('admin') };
      const slow = { rateLimit: { max: 40, timeWindow: '1 minute' } };

      api.get('/me', async ({ user }) => ({ ...person(user), rights: user.rights }));
      api.get('/settings', async () => ({
        exchangeClientId: config.exchangeClientId,
        copilotClientId: config.copilotClientId,
        defaultGatewayId: config.defaultGatewayId,
        /** Whether this tenant's network reaches into Cowork's own environment. */
        extended: Boolean(config.coworkEnvironmentId),
        /** Whether WIQD may create connections that Microsoft runs. */
        managed: config.managed,
        /** Whether it may use ready-made servers in Agent 365 and build new ones, and where those live. */
        agent365: Boolean(config.agentEnvironmentId),
        agentEnvironmentId: config.agentEnvironmentId,
        /** The gateways of other vendors that setup runs, so that every option has something to show. */
        vendors: VENDORS.filter((v) => config.vendorUrls[v]),
        /** Where demo systems run, if anywhere, and the permission that reading their records takes. */
        demos: { public: Boolean(config.demoUrl), private: Boolean(config.demoPrivateUrl), scope: config.demoScope },
      }));

      api.get('/overview', async ({ user }) => {
        const [all, allPlugins, spaces, jobs, recent, deployment] = await Promise.all([
          store.list('connection'),
          store.list('plugin'),
          workspaces.all(),
          store.list('job', { newestBy: 'requestedAt', limit: 20 }),
          store.list('entry', { newestBy: 'at', limit: 12 }),
          signing.state(),
        ]);
        // Nobody has to wait for this. The next look at the page has what it finds.
        if (Date.now() - looked > LOOK_AGAIN && all.some((c) => isPublished(c) && c.gateway)) {
          void look(user).catch(() => undefined);
        }
        return {
          connections: all,
          plugins: allPlugins,
          workspaces: spaces,
          jobs,
          recent,
          deployment,
        };
      });

      // Finding systems
      api.post('/discover', { ...build, config: slow }, async (request) => {
        const { url, visit } = z.object({ url: HttpsUrl, visit: Visit.optional() }).parse(request.body);
        const token = visit
          ? await cloud.finishVisit(url, originOf(request), visit)
          : z.string().max(16_000).default('').parse(request.headers['x-system-token']);
        const found = await cloud.discover(url, token);
        const suited = async (tools: Tool[]) => offWhereRefused(tools, await store.list('connection'));
        if (token || found.outcome !== 'sign-in' || !isAgent365(url)) {
          return { ...found, tools: await suited(found.tools) };
        }
        // The Agent 365 Gateway takes the person's own work account, so nobody has to sign in again.
        try {
          const tools = await cloud.registered(request.user, { system: { url }, signIn: found.signIn });
          const message = `Registered in Agent 365, with ${count(tools.length, 'tool')}.`;
          return { ...found, outcome: 'ready', message, tools: await suited(tools) };
        } catch (error) {
          if (!(error instanceof Problem)) throw error;
          return { ...found, message: error.message, needs: error.code, link: error.extra.link ?? '' };
        }
      });
      api.post('/discover/visit', { ...build, config: slow }, async (request) => {
        const Own = Visit.pick({ clientSecret: true }).extend({ clientId: z.string().max(2000).default('') });
        const { url, ...own } = Own.extend({ url: HttpsUrl }).parse(request.body);
        return cloud.startVisit(url, originOf(request), own);
      });
      api.post('/discover/api', { ...build, config: slow }, async (request) => {
        const { url, content } = z
          .object({
            url: z.union([z.literal(''), HttpsUrl]).default(''),
            content: z.string().max(2_000_000).default(''),
          })
          .parse(request.body);
        const source = content || (await cloud.document(url));
        try {
          const found = discoverOpenApi(source, url);
          return { ...found, tools: offWhereRefused(found.tools, await store.list('connection')), content: source };
        } catch (error) {
          throw new Problem(400, 'invalid', error instanceof Error ? error.message : 'This file could not be read.');
        }
      });
      /** What a server in Agent 365 could do with a connector, Microsoft Graph, Dataverse or a REST API. */
      api.post('/actions', { ...build, config: slow }, async (request) => {
        const { kind, ref } = Piece.pick({ kind: true, ref: true }).parse(request.body);
        if (kind !== 'api') return cloud.actions(request.user, { kind, ref });
        const url = HttpsUrl.parse(ref.startsWith('/') ? `${originOf(request)}${ref}` : ref);
        const { tools } = discoverOpenApi(await cloud.document(url), url);
        return tools.map(({ name, title, description, access }) => ({
          id: name,
          title: title || name,
          description,
          access,
        }));
      });
      api.get('/registry', { config: slow }, async (request) => cloud.registry(Query.parse(request.query).q));
      /** What the admin center and Defender have about each plugin of this Studio. */
      api.get('/portals', { config: slow }, async ({ user }) => cloud.portals(user, await store.list('plugin')));
      /** Where the calls of Copilot come from, as Microsoft publishes it. */
      api.get('/addresses', async ({ user }) => cloud.addresses(user));

      /** What an administrator enters so that Agent 365 takes in the setup's LiteLLM. Azure decides who may see its key. */
      api.get('/litellm', { ...admin, config: slow }, async ({ user }) => {
        const url = config.vendorUrls.litellm;
        if (!url) throw new Problem(404, 'not_found', 'LiteLLM is not set up. Setup can add it.');
        return { url, key: await cloud.litellmKey(user) };
      });

      // Demo systems
      const DemoId = z.object({ id: z.string().regex(/^[a-z0-9]{2,40}$/) });
      const systemToken = (request: FastifyRequest) =>
        z.string().max(16_000).default('').parse(request.headers['x-system-token']);
      api.get('/demos', async () => demos.list());
      api.get('/demos/:id', async (request) => demos.get(DemoId.parse(request.params).id));
      api.post('/demos/:id/connect', build, async (request, reply) => {
        const way = z
          .object({
            path: z.enum(PATHS),
            inside: z.boolean().default(false),
            apim: z.boolean().default(false),
            vendor: z.enum(VENDORS).optional(),
            registered: z.boolean().default(false),
          })
          .parse(request.body);
        const from = { token: systemToken(request), origin: originOf(request) };
        const made = await demos.connect(request.user, DemoId.parse(request.params).id, way, from);
        await workspaces.adopt(workspaceOf(request), { connections: [made.id] });
        return reply.status(201).send(made);
      });
      api.get('/demos/:id/data', async (request) => demos.data(DemoId.parse(request.params).id, systemToken(request)));
      api.post('/demos/:id/ask', build, async (request) => {
        const { question } = z.object({ question: z.number().int().min(0).max(100) }).parse(request.body);
        return demos.ask(DemoId.parse(request.params).id, question, systemToken(request));
      });
      api.post('/demos/:id/reset', build, async (request) =>
        demos.reset(request.user, DemoId.parse(request.params).id, systemToken(request)),
      );

      // Connections
      api.get('/connections', async () => store.list('connection'));
      api.post('/connections', build, async (request, reply) => {
        const { spec, ...input } = ConnectionInput.extend({ spec: z.string().max(2_000_000).default('') }).parse(
          request.body,
        );
        const made = await connections.create(request.user, input, spec);
        await workspaces.adopt(workspaceOf(request), { connections: [made.id] });
        return reply.status(201).send(made);
      });
      api.get('/connections/:id', async (request) => connections.get(Id.parse(request.params).id));
      api.put('/connections/:id', build, async (request) => {
        const { etag, spec, ...input } = ConnectionInput.extend({
          etag: z.string().max(200).default(''),
          spec: z.string().max(2_000_000).default(''),
        }).parse(request.body);
        const { id } = Id.parse(request.params);
        if (spec) await store.put('spec', { id, content: spec });
        return connections.update(request.user, id, input, etag);
      });
      api.delete('/connections/:id', build, async (request, reply) => {
        const { id } = Id.parse(request.params);
        await connections.remove(request.user, id);
        await workspaces.forget(id);
        return reply.status(204).send();
      });
      api.post('/connections/:id/submit', build, async (r) => connections.submit(r.user, Id.parse(r.params).id));
      api.post('/connections/:id/approve', approve, async (r) =>
        connections.approve(r.user, Id.parse(r.params).id, Comment.parse(r.body ?? {}).comment),
      );
      api.post('/connections/:id/return', approve, async (r) =>
        connections.sendBack(r.user, Id.parse(r.params).id, Comment.parse(r.body ?? {}).comment),
      );
      api.post('/connections/:id/publish', build, async (r) =>
        connections.publish(r.user, Id.parse(r.params).id, Secret.parse(r.body ?? {}).secret),
      );
      api.post('/connections/:id/pause', build, async (r) => connections.pause(r.user, Id.parse(r.params).id));
      api.post('/connections/:id/resume', build, async (r) => connections.resume(r.user, Id.parse(r.params).id));
      api.post('/connections/:id/retire', build, async (r) => connections.retire(r.user, Id.parse(r.params).id));
      api.post('/connections/:id/inspect', build, async (request, reply) => {
        await connections.startInspection(
          request.user,
          Id.parse(request.params).id,
          Secret.parse(request.body ?? {}).secret,
        );
        return reply.status(202).send({});
      });
      api.post('/connections/:id/open', build, async (request, reply) =>
        reply.status(202).send(await connections.open(request.user, Id.parse(request.params).id)),
      );
      /** Looks whether an administrator has approved a system that waits for that in Agent 365. */
      api.post('/connections/:id/opened', { ...build, config: slow }, async (r) =>
        connections.opened(r.user, Id.parse(r.params).id),
      );
      api.post('/connections/:id/scan', build, async (r) => {
        const { id } = Id.parse(r.params);
        const { secret, visit } = Look.parse(r.body ?? {});
        const token = visit
          ? await cloud.finishVisit((await connections.get(id)).system.url, originOf(r), visit)
          : systemToken(r);
        return connections.scan(r.user, id, { token, secret });
      });
      for (const decision of ['accept', 'refuse'] as const) {
        api.post(`/connections/:id/${decision}`, approve, async (r) =>
          connections.settleTools(
            r.user,
            Id.parse(r.params).id,
            decision === 'accept',
            z.object({ tools: z.array(z.string().max(128)).max(500).default([]) }).parse(r.body ?? {}).tools,
          ),
        );
      }
      api.post('/connections/:id/call', { ...build, config: slow }, async (request) => {
        const { tool, args, confirmed } = z
          .object({
            tool: z.string().max(128),
            args: z.record(z.string(), z.unknown()).default({}),
            confirmed: z.boolean().default(false),
          })
          .parse(request.body);
        const { id } = Id.parse(request.params);
        return connections.call(request.user, id, tool, args, confirmed, systemToken(request));
      });
      api.get('/connections/:id/history', async (request) => bench.history(Id.parse(request.params).id));
      /** Exactly what publishing would send to Azure, with every secret hidden. */
      api.get('/connections/:id/plan', async (request) => {
        const c = await connections.get(Id.parse(request.params).id);
        const gateway = azureGateway(c);
        if (!gateway || !isPublished(c)) return { resources: [] };
        if (gateway.kind === 'api-management') {
          const resources = compileApim(c, apimOptions(config, c, gateway, c.deployed?.by.id ?? c.createdBy.id, '{}'));
          return { resources: resources.map((r) => ({ title: r.title, path: r.path, body: redact(r.body) })) };
        }
        const exchange = { applicationId: config.exchangeClientId, identityClientId: config.gatewayIdentityClientId };
        const body = compileToolServer(c, { mode: 'live', exchange, secret: 'hidden', spec: 'hidden' });
        return { resources: [{ title: 'Tool server', path: `/toolServers/${gateway.server}`, body: redact(body) }] };
      });
      api.get('/connections/:id/riskpack', async (request, reply) => {
        const c = await connections.get(Id.parse(request.params).id);
        const pack = riskPack(c, await bench.rules(), await bench.history(c.id), await store.list('connection'));
        return reply.type('text/html; charset=utf-8').send(pack);
      });

      // Plugins
      api.get('/plugins', async () => store.list('plugin'));
      api.post('/plugins', build, async (request, reply) => {
        const made = await plugins.create(request.user, PluginInput.parse(request.body));
        await workspaces.adopt(workspaceOf(request), { plugins: [made.id] });
        return reply.status(201).send(made);
      });
      api.get('/plugins/:id', async (request) => plugins.get(Id.parse(request.params).id));
      api.put('/plugins/:id', build, async (request) => {
        const { etag, ...input } = PluginInput.extend({ etag: z.string().max(200).default('') }).parse(request.body);
        return plugins.update(request.user, Id.parse(request.params).id, input, etag);
      });
      api.delete('/plugins/:id', build, async (request, reply) => {
        const { id } = Id.parse(request.params);
        await plugins.remove(request.user, id);
        await workspaces.forget(id);
        return reply.status(204).send();
      });
      for (const kind of ['package', 'deploy', 'withdraw'] as const) {
        api.post(`/plugins/:id/${kind}`, build, async (request, reply) =>
          reply.status(202).send(await plugins.request(request.user, Id.parse(request.params).id, `plugin.${kind}`)),
        );
      }
      api.get('/plugins/:id/portable', async (request) => plugins.portable(Id.parse(request.params).id));
      api.get('/plugins/:id/zip', async (request, reply) => {
        const plugin = await plugins.get(Id.parse(request.params).id);
        const saved = await store.get('package', plugin.id);
        if (!saved) throw new Problem(404, 'not_found', 'Package this plugin first.');
        return reply
          .type('application/zip')
          .header('content-disposition', `attachment; filename="${plugin.slug}-${plugin.version}.zip"`)
          .send(Buffer.from(saved.base64, 'base64'));
      });

      // Workspaces
      api.get('/workspaces', async () => workspaces.all());
      api.post('/workspaces', build, async (request, reply) =>
        reply.status(201).send(await workspaces.create(request.user, WorkspaceInput.parse(request.body))),
      );
      api.get('/workspaces/:id', async (request) => workspaces.get(Id.parse(request.params).id));
      api.put('/workspaces/:id', build, async (request) => {
        const { etag, ...input } = WorkspaceInput.extend({ etag: z.string().max(200).default('') }).parse(request.body);
        return workspaces.update(request.user, Id.parse(request.params).id, input, etag);
      });
      api.post('/workspaces/:id/add', build, async (request) => {
        const ids = z.array(z.uuid()).max(150).default([]);
        const items = z.object({ connections: ids, plugins: ids, made: ids }).parse(request.body);
        return workspaces.add(Id.parse(request.params).id, items);
      });
      api.delete('/workspaces/:id', build, async (request, reply) => {
        await workspaces.remove(request.user, Id.parse(request.params).id);
        return reply.status(204).send();
      });

      // Work that is longer than a request
      api.get('/jobs', async () => store.list('job', { newestBy: 'requestedAt', limit: 30 }));
      api.get('/deployment', async () => signing.state());
      /** Takes WIQD's own sign-in. Whoever sends it has agreed to WIQD's terms. */
      api.put('/deployment', { ...admin, config: slow }, async ({ user, body }) => {
        const { signIn } = z.object({ signIn: z.string().max(20_000), terms: z.literal(true) }).parse(body);
        const state = await signing.take(person(user), signIn);
        await bench.record(user, 'Gave WIQD its sign-in', state.account);
        return state;
      });
      /** Takes back whatever would stay at Microsoft. Setup asks for it before it deletes the Studio. */
      api.post('/clear', admin, async ({ user }, reply) =>
        reply.status(202).send(await bench.queue(user, 'studio.clear', 'studio', 'Everything at Microsoft')),
      );

      // Governance and protection
      api.get('/rules', async () => bench.rules());
      api.put('/rules', admin, async (request) => bench.setRules(request.user, Rules.parse(request.body)));
      api.get('/activity', async () => store.list('entry', { newestBy: 'at', limit: 300 }));
      api.get('/calls', async ({ user, query }) => {
        const [log, all] = await Promise.all([
          cloud.activity(user, Hours.parse(query).hours),
          store.list('connection'),
        ]);
        // A gateway can hold more than the Studio put there, and its log remembers what is long gone.
        const known = new Set(all.map((c) => azureGateway(c)?.server));
        const totals = log.totals.filter((t) => known.has(t.server));
        const latest = log.latest.filter((c) => known.has(c.server));
        if (governs(user)) return { totals, latest };
        const nameless = (c: ToolCall) => (c.person.id === user.id ? c : { ...c, person: { id: '', name: '' } });
        return { totals, latest: latest.map(nameless) };
      });
      api.get('/calls/:trace', async ({ user, params, query }) => {
        const { trace } = z.object({ trace: z.string().regex(/^[0-9a-f]{32}$/) }).parse(params);
        const { request } = z.object({ request: z.string().max(32).default('') }).parse(query);
        const route = await cloud.route(user, trace, request);
        // Whoever recorded the call says who made it. Without a gateway, only the system can.
        const people = route.exchanges.flatMap((x) => (x.caller?.person.id ? [x.caller.person.id] : []));
        if (!governs(user) && people.some((id) => id !== user.id)) {
          throw forbidden('This call was made by someone else. Only approvers and administrators can inspect it.');
        }
        return route;
      });
      api.get('/connections/:id/facts', async (request) =>
        cloud.facts(request.user, await connections.get(Id.parse(request.params).id)),
      );
      /** Calls that the system itself reported, for a route that no Azure gateway of the customer's is on. */
      api.get('/connections/:id/arrivals', async ({ user, params }) => {
        const calls = await cloud.arrivals(user, await connections.get(Id.parse(params).id));
        return calls.map((c) =>
          governs(user) || c.person.id === user.id ? c : { ...c, person: { id: '', name: '' } },
        );
      });
      api.post('/connections/:id/network-test', { ...build, config: slow }, async (request, reply) =>
        reply.status(202).send(await connections.startNetworkTest(request.user, Id.parse(request.params).id)),
      );
      api.get('/labels', async ({ user }) => cloud.labels(user));
      api.post('/audit', { config: slow }, async (request) => {
        const { hours, person: upn } = z
          // Purview's standard audit keeps records for 180 days.
          .object({ hours: z.number().int().min(1).max(4320).default(24), person: z.string().max(320).default('') })
          .parse(request.body);
        return { id: await cloud.startAudit(request.user, hours, upn) };
      });
      api.get('/audit/:id', async (request) => {
        const { id } = z.object({ id: z.string().max(80) }).parse(request.params);
        const { next } = z.object({ next: z.string().max(4000).default('') }).parse(request.query);
        return cloud.readAudit(request.user, id, next);
      });

      // Copilot itself
      api.post('/copilot/ask', { config: slow }, async ({ user, body }) => {
        const { question, offset, zone } = z
          .object({
            question: z.string().trim().min(2).max(4000),
            offset: z.number().int().min(-840).max(840).default(0),
            zone: z.string().max(80).default('UTC'),
          })
          .parse(body);
        return cloud.ask(user, question, { offset, zone });
      });
      api.post('/copilot/resume', { config: slow }, async ({ user, body }) => {
        const { allow, words, ...run } = z
          .object({
            task: z.string().min(1).max(200),
            conversation: z.string().max(200),
            question: z.string().max(4000).default(''),
            pause: z.object({
              kind: z.enum(['sign-in', 'confirm', 'input']),
              source: z.string().max(400).default(''),
              // It holds everything that the call would send.
              action: z.string().max(200_000).default(''),
              request: z.string().max(400).default(''),
            }),
            allow: z.boolean().default(true),
            words: z.string().max(4000).default(''),
          })
          .parse(body);
        return cloud.resume(user, run, { allow, words });
      });
      api.get('/copilot/trail', async ({ user, query }) =>
        cloud.trail(user, z.object({ at: z.iso.datetime() }).parse(query).at),
      );
      api.get('/ready', async ({ user }) => {
        const [found, plugins] = await Promise.all([cloud.ready(user), store.list('plugin')]);
        const mine = plugins.filter((p) => p.state === 'deployed').length;
        const plugin = {
          id: 'plugin',
          state: mine ? 'on' : 'off',
          detail: mine ? `${count(mine, 'plugin')} in Copilot.` : '',
        };
        return [plugin, ...found];
      });

      // Gateways and directory
      api.get('/gateways', async ({ user }) => look(user));
      api.get('/gateways/servers', async (request) => {
        const { id } = z.object({ id: z.string().max(600) }).parse(request.query);
        return cloud.servers(request.user, id);
      });
      api.get('/groups', async (request) => cloud.groups(request.user, Query.parse(request.query).q));
      api.get('/people', async (request) => cloud.people(request.user, Query.parse(request.query).q));
    },
    { prefix: '/api' },
  );

  const root = config.webRoot ? resolve(config.webRoot) : '';
  if (root && existsSync(root)) {
    const page = readFileSync(resolve(root, 'index.html'), 'utf8');
    await app.register(fastifyStatic, {
      root,
      index: false,
      wildcard: true,
      setHeaders: (reply, path) => {
        reply.header(
          'cache-control',
          /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache',
        );
      },
    });
    app.get('/', (_, reply) => reply.type('text/html; charset=utf-8').header('cache-control', 'no-cache').send(page));
    app.setNotFoundHandler((request, reply) => {
      // What comes after the question mark can name any system, so it may end like a file does.
      const [path] = request.url.split('?') as [string];
      const isPage = request.method === 'GET' && !path.startsWith('/api/') && !/\.\w+$/.test(path);
      if (isPage) return reply.type('text/html; charset=utf-8').header('cache-control', 'no-cache').send(page);
      return reply.status(404).send({ error: 'not_found', message: 'There is nothing at this address.' });
    });
  }
  return app;
}

/** Who used what is personal data, so only the people who govern the Studio see other people's calls. */
const governs = (user: User) => user.rights.includes('approve') || user.rights.includes('admin');
