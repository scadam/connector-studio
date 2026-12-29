import {
  type AzureGateway,
  connectDemo,
  connectExample,
  type Demo,
  type DemoAnswer,
  demoAt,
  type DemoData,
  demoSlug,
  type DemoSummary,
  type DemoWay,
  discoverOpenApi,
  type Example,
  exampleOf,
  haveOf,
  isManaged,
  isOwnGateway,
  offWhereRefused,
  PATH_FACTS,
  PRICES_SPEC,
  sameGroup,
  summarize,
  type Tool,
} from '@studio/core';
import exported from '@studio/core/data/demos.json';
import type { User } from './auth.ts';
import type { Cloud } from './cloud.ts';
import type { Config } from './config.ts';
import type { Connections } from './connections.ts';
import { conflict, invalid, notFound } from './problem.ts';
import type { Stored } from './store.ts';
import type { Workbench } from './workbench.ts';

const DEMOS = new Map((exported as unknown as Demo[]).map((d) => [d.id, d]));
const IDS = new Set(DEMOS.keys());

/** Which demo an address belongs to. Only the hosts that this Studio runs itself count. */
export const demoBehind = (config: Config, url: string): string =>
  demoAt(url, [config.demoUrl, config.demoPrivateUrl], IDS);

/** Connects the demo systems, and shows and resets their records. */
export class Demos {
  private readonly config: Config;
  private readonly cloud: Cloud;
  private readonly bench: Workbench;
  private readonly connections: Connections;

  constructor(config: Config, cloud: Cloud, bench: Workbench, connections: Connections) {
    this.config = config;
    this.cloud = cloud;
    this.bench = bench;
    this.connections = connections;
  }

  list(): DemoSummary[] {
    return [...DEMOS.values()].map(summarize);
  }

  get(id: string): Demo {
    const demo = DEMOS.get(id);
    if (!demo) throw notFound('This demo');
    return demo;
  }

  /** Makes a draft with everything filled in. Rules and approvals apply to it like to any other connection. */
  async connect(
    user: User,
    id: string,
    wanted: DemoWay,
    { token = '', origin = '' } = {},
  ): Promise<Stored<'connection'>> {
    const example = exampleOf(id);
    if (example) return this.connectExample(user, example, wanted, token, origin);
    const demo = this.get(id);
    const { demoUrl, demoPrivateUrl, demoScope } = this.config;
    const { inside, host } = this.placeOf(wanted, demoUrl, demoPrivateUrl);
    const others = await this.connections.all();
    const twin = haveOf({ ...wanted, system: id, inside, exact: true }, others);
    if (twin) throw invalid(`${twin.displayName} exists already.`);
    const { path, gateway } = await this.through(user, wanted);
    const way = { path, inside, apim: gateway?.kind === 'api-management' };
    const rules = await this.bench.rules();
    const input = connectDemo(demo, way, { host, scope: demoScope, gateway }, rules.noDestructive);
    const tools = offWhereRefused(input.tools, others);
    return this.connections.create(user, { ...input, tools }, '', demoSlug(id, way));
  }

  /** Where a system runs: on the internet, or on the private network when somebody wants it there. */
  private placeOf(
    { path, inside: wanted, apim }: DemoWay,
    open: string,
    closed: string,
  ): { inside: boolean; host: string } {
    const inside = path === 'extended' || (isOwnGateway(path) && wanted === true);
    if (inside && apim) throw conflict("The setup's API Management instance can't reach a private network.");
    const host = inside ? closed : open;
    if (!host) {
      throw conflict(
        inside
          ? 'The private copies of the demo systems are not set up. Start the Studio setup again and switch them on.'
          : 'The demo systems are not set up. Start the Studio setup again and switch them on.',
      );
    }
    if (path === 'extended' && !this.config.coworkEnvironmentId) {
      throw conflict("Your network isn't joined to Cowork's environment yet. Setup can do that.");
    }
    return { inside, host };
  }

  /** Connects one of the three examples. Unlike a demo's, their tools have to be read first. */
  private async connectExample(user: User, e: Example, wanted: DemoWay, token: string, origin: string) {
    const { exampleUrl, examplePrivateUrl, demoScope } = this.config;
    // Microsoft's own two are on the internet, wherever somebody would like them to be.
    const { inside, host } = this.placeOf(wanted, e.url || exampleUrl, e.url ? '' : examplePrivateUrl);
    const others = await this.connections.all();
    const twin = haveOf({ ...wanted, system: e.id, inside, exact: true }, others);
    if (twin) throw invalid(`${twin.displayName} exists already.`);
    const { path, gateway } = await this.through(user, wanted);
    const spec = e.kind === 'openapi' ? `${origin}${PRICES_SPEC}` : '';
    const content = spec && (await this.cloud.document(spec));
    // The private copy offers the same tools as the public one, which everybody can ask.
    const read = content ? discoverOpenApi(content, spec).tools : await this.toolsAt(e.url || exampleUrl, token);
    const input = connectExample(
      e,
      { path, inside, apim: gateway?.kind === 'api-management' },
      {
        url: host,
        specUrl: spec.startsWith('https:') ? spec : '',
        scope: e.signIn === 'entra' ? demoScope : '',
        gateway,
        tools: read,
      },
    );
    return this.connections.create(user, { ...input, tools: offWhereRefused(input.tools, others) }, content);
  }

  private async toolsAt(url: string, token: string): Promise<Tool[]> {
    const found = await this.cloud.discover(url, token);
    if (found.outcome !== 'ready') throw conflict(found.message);
    return found.tools;
  }

  /** The gateway that a demo goes through, or that reads its tools. Agent 365 knows it or not, which makes the path. */
  private async through(
    user: User,
    { path, apim = false }: DemoWay,
  ): Promise<{ path: DemoWay['path']; gateway: Omit<AzureGateway, 'server' | 'namespace'> | null }> {
    if (path === 'direct' || path === 'managed') return { path, gateway: null };
    const wanted = this.config.defaultGatewayId;
    const usable = (await this.cloud.gateways(user)).filter(
      (g) => g.hostname && g.kind === (apim ? 'api-management' : 'ai-gateway'),
    );
    // An API Management instance that setup didn't make is somebody's own, and none of the examples' business.
    const found = apim
      ? usable.find((g) => sameGroup(g.id, wanted))
      : (usable.find((g) => g.id === wanted) ?? usable[0]);
    if (!found) {
      const needs = apim ? 'the API Management instance of the setup' : 'an Azure AI Gateway';
      throw conflict(`“${PATH_FACTS[path].title}” needs ${needs}, and you have none yet.`);
    }
    const { id, name, kind, tier, hostname, registered } = found;
    const known = isManaged(path) || typeof registered !== 'boolean' ? path : registered ? 'registered' : 'gateway';
    return { path: known, gateway: { id, name, kind, tier, hostname } };
  }

  data(id: string, token: string): Promise<DemoData> {
    this.get(id);
    return this.cloud.demoData(id, token);
  }

  /** Asks a suggested question without Copilot, so people can see an answer or a change right away. */
  ask(id: string, question: number, token: string): Promise<DemoAnswer> {
    if (!this.get(id).asks[question]) throw notFound('This question');
    return this.cloud.demoAsk(id, token, question);
  }

  async reset(user: User, id: string, token: string): Promise<DemoData> {
    const demo = this.get(id);
    const fresh = await this.cloud.demoData(id, token, true);
    await this.bench.record(user, 'Reset a demo', demo.product, id, 'Every record is as it was at the start.');
    return fresh;
  }
}
