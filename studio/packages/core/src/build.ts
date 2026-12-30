import { type Demo, demoPlugin, type DemoSummary, demoTool, type DemoWay, firstLook, MAKER } from './demos.ts';
import { exampleOf, onlyAtMicrosoft } from './examples.ts';
import type { Ask, Connection, Job, PathId, Plugin, PluginInput, Rules, Workspace } from './model.ts';
import {
  awaitsAdmin,
  azureGateway,
  DATA_POLICY,
  isInAgent365,
  isMade,
  isManaged,
  isPublished,
  isRegistered,
  needsOpening,
  type Vendor,
  vendorOf,
} from './paths.ts';
import { partKey, type Recipe, type RecipePlugin } from './recipes.ts';
import { draftSkill } from './skill.ts';
import { listOf, shorten } from './words.ts';
import { partName, planOf, type PlanPart, sharedOf } from './workspaces.ts';

/*
 * Turns a plan into a workspace, through the same API that the Studio's pages use. The Studio runs this in the browser,
 * and setup runs it on somebody's PC. It can stop anywhere: the next run finds what is there and carries on.
 */

export interface Client {
  call<T>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<T>;
  /** A token for a system itself, so that the Studio can read its tools once. */
  tokenFor(scope: string): Promise<string>;
  pause(ms: number): Promise<void>;
}

export type TaskState = 'waiting' | 'running' | 'done' | 'skipped' | 'failed';

/** One connection or plugin on its way. */
export interface Task {
  id: string;
  kind: 'system' | 'plugin';
  name: string;
  path?: PathId;
  state: TaskState;
  /** What happens right now, what came of it, or what stands in the way. */
  detail: string;
}

/** What somebody wants. */
export interface Order {
  /** A workspace that exists already. Only what is missing is added. */
  id?: string;
  name: string;
  about: string;
  recipe: string;
  asks: Ask[];
  parts: PlanPart[];
  plugins: RecipePlugin[];
  /** Whether every demo system also gets a plugin of its own. */
  each: boolean;
  /** Set by setup: whatever it finds was made by an earlier run, so it carries on with it. */
  own?: boolean;
  /** How long to try again while new access spreads, in minutes. */
  patience?: number;
}

/** What a ready-made demo asks for, before anybody changes it. */
export const orderFor = (r: Recipe, parts: PlanPart[], names: ReadonlyMap<string, string>): Order => ({
  name: r.name,
  about: r.about,
  recipe: r.id,
  asks: r.asks.map(({ text, uses }) => ({ text, uses: uses.map((id) => exampleOf(id)?.name ?? names.get(id) ?? id) })),
  parts,
  plugins: r.plugins,
  each: r.each,
});

/** Looks at what is there, and says what a ready-made demo still needs. */
export async function readOrder(client: Client, recipe: Recipe): Promise<Order> {
  type Settings = Parameters<typeof sharedOf>[0];
  type Gateways = Parameters<typeof sharedOf>[1];
  const [{ connections, workspaces }, settings, gateways, rules, demos] = await Promise.all([
    client.call<{ connections: Connection[]; workspaces: Workspace[] }>('GET', '/overview'),
    client.call<Settings>('GET', '/settings'),
    client.call<Gateways>('GET', '/gateways'),
    client.call<Rules>('GET', '/rules'),
    client.call<DemoSummary[]>('GET', '/demos'),
  ]);
  const names = new Map(demos.map((d) => [d.id, d.product]));
  const parts = planOf(recipe.parts, { connections, shared: sharedOf(settings, gateways, rules), names });
  const known = workspaces.find((w) => w.recipe === recipe.id);
  return { ...(known ? { id: known.id } : {}), ...orderFor(recipe, parts, names) };
}

/** One plugin for all the systems of a workspace that somebody put together. */
export const pluginFor = (name: string, about: string, parts: PlanPart[]): RecipePlugin => {
  const systems = listOf([...new Set(parts.map((p) => p.name))]);
  return {
    name: name.slice(0, 30).trim(),
    summary: shorten(about.length >= 10 ? about : `Works with ${systems}.`, 80),
    description: `${about} It works with ${systems}. Made with Copilot Connector Studio.`.trim(),
    needs: parts.map(partKey),
    likes: [],
    skills: [],
    own: true,
  };
};

/** A reason to leave something out that isn't a failure. */
class Skip extends Error {}
function skip(why: string): never {
  throw new Skip(why);
}

export async function buildWorkspace(
  client: Client,
  order: Order,
  report: (tasks: Task[], workspace: Workspace) => void = () => undefined,
): Promise<{ workspace: Workspace; tasks: Task[] }> {
  const call: Client['call'] = (...request) => client.call(...request);
  const { rights } = await call<{ rights: string[] }>('GET', '/me');
  const settings = await call<{ demos: { scope: string } }>('GET', '/settings');
  const { name, about, recipe, asks } = order;
  let workspace = order.id
    ? await call<Workspace>('GET', `/workspaces/${order.id}`)
    : await call<Workspace>('POST', '/workspaces', { name, about, recipe, asks });
  const here = { 'x-workspace': workspace.id };

  const possible = order.parts.filter((p) => p.have || !p.why);
  const tasks: Task[] = possible.map((p) => ({
    id: p.key,
    kind: 'system',
    name: p.have?.displayName ?? partName(p, p.name),
    path: p.have?.path ?? p.path,
    state: 'waiting',
    detail: '',
  }));
  const tell = () =>
    report(
      tasks.map((t) => ({ ...t })),
      workspace,
    );
  const task = (id: string) => tasks.find((t) => t.id === id)!;

  /** Runs one task. A problem with it doesn't stop the others. */
  const attempt = async (t: Task, work: (say: (detail: string) => void) => Promise<string>) => {
    const set = (state: TaskState, detail: string) => {
      Object.assign(t, { state, detail });
      tell();
    };
    set('running', '');
    for (let again = 3; ; again--) {
      try {
        return set('done', await work((detail) => set('running', detail)));
      } catch (error) {
        // An earlier run was still busy with it, or somebody else is. So it looks again.
        if (again && (error as { status?: number }).status === 409) {
          await client.pause(2000);
          continue;
        }
        const message = error instanceof Error ? error.message : String(error);
        return set(error instanceof Skip ? 'skipped' : 'failed', message);
      }
    }
  };
  const include = async (items: { connections?: string[]; plugins?: string[]; made?: string[] }) => {
    workspace = await call<Workspace>('POST', `/workspaces/${workspace.id}/add`, items);
  };

  const demos = new Map<string, Demo>();
  const demoOf = async (id: string) => {
    if (!demos.has(id)) demos.set(id, await call<Demo>('GET', `/demos/${id}`));
    return demos.get(id)!;
  };
  /** Whether WIQD has something about this in hand or in line, perhaps from an earlier run. */
  const inLine = async (subject: string) =>
    (await call<Job[]>('GET', '/jobs')).some((j) => j.subjectId === subject && /queued|running/.test(j.state));
  /** Waits for the PC that runs WIQD. */
  const finished = async (subject: string, say: (detail: string) => void, what: string) => {
    let idle = 0;
    for (let i = 0; i < 300; i++) {
      const jobs = await call<Job[]>('GET', '/jobs');
      const job = jobs.find((j) => j.subjectId === subject);
      if (!job || job.state === 'succeeded') return;
      if (job.state === 'failed' || job.state === 'cancelled') throw new Error(job.error || 'WIQD stopped.');
      // Work that nobody takes stays in line. It is done as soon as somebody opens the window. One that just opened
      // needs a few seconds before it asks for work.
      idle = job.state === 'queued' && !(await helped(client, jobs)) ? idle + 1 : 0;
      if (idle > 3) skip(`${what} as soon as the Start-Studio window is open on your PC.`);
      const step = job.steps.find((s) => s.state === 'running');
      say(step ? [step.title, step.detail].filter(Boolean).join('. ') : 'Waiting for WIQD');
      await client.pause(3000);
    }
    throw new Error('WIQD took too long. The Studio shows where it stopped.');
  };

  /** Every connection that works, by its part. */
  const ready = new Map<string, Connection>();
  /** What this run created, by its part. */
  const created = new Map<string, Connection>();

  const connect = async (part: PlanPart, say: (detail: string) => void): Promise<string> => {
    let c = created.get(part.key) ?? part.have;
    if (c) {
      await include({ connections: [c.id], ...(order.own ? { made: [c.id] } : {}) });
      const mine = order.own === true || workspace.made.includes(c.id);
      c = await call<Connection>('GET', `/connections/${c.id}`);
      if (c.state === 'live') ready.set(part.key, c);
      if (!mine) return c.state === 'live' ? 'You had it already' : skip('You have it, but it is not live yet.');
    } else {
      say('Filling it in');
      const { path, vendor } = part;
      const wanted: DemoWay = {
        path,
        inside: part.inside === true,
        apim: part.apim === true,
        registered: part.registered === true,
        ...(vendor ? { vendor } : {}),
      };
      const own = exampleOf(part.system)?.signIn === 'entra' && !onlyAtMicrosoft(part.system);
      const asks = own ? await client.tokenFor(settings.demos.scope) : '';
      c = await call<Connection>('POST', `/demos/${part.system}/connect`, wanted, {
        ...here,
        ...(asks ? { 'x-system-token': asks } : {}),
      });
      created.set(part.key, c);
      Object.assign(task(part.key), { name: c.displayName, path: c.path });
    }
    const { id } = c;
    if (needsOpening(c)) {
      say('Waiting for Agent 365');
      if (!(await inLine(id))) await call('POST', `/connections/${id}/open`, {});
      await finished(id, say, isRegistered(c) ? 'Agent 365 takes it in' : 'Agent 365 gets it ready');
      c = await call<Connection>('GET', `/connections/${id}`);
    }
    if (c.state === 'draft') {
      say('Approving it');
      if (c.review.state !== 'waiting') await call('POST', `/connections/${id}/submit`, {});
      if (!rights.includes('approve')) skip('Waits for somebody who may approve connections.');
      try {
        c = await call<Connection>('POST', `/connections/${id}/approve`, { comment: `Made for “${name}”.` });
      } catch (error) {
        if ((error as { status?: number }).status === 403) skip((error as Error).message);
        throw error;
      }
    }
    if (c.state === 'approved') {
      const made = isMade(c);
      say(made ? 'Waiting for WIQD' : 'Publishing it');
      if (!made || !(await inLine(id))) c = await call<Connection>('POST', `/connections/${id}/publish`, {});
      if (made) {
        await finished(id, say, 'WIQD creates it');
        c = await call<Connection>('GET', `/connections/${id}`);
      }
    }
    if (c.state !== 'live') skip('It is not live yet.');
    ready.set(part.key, c);
    return prove(part, c, say);
  };

  /** Asks a harmless question, wherever the Studio itself can ask one. That proves the whole route. */
  const prove = async (part: PlanPart, c: Connection, say: (detail: string) => void): Promise<string> => {
    if (awaitsAdmin(c)) {
      say('Looking whether an administrator approved it');
      // An approval arrives within some minutes, and nobody has to wait for it here.
      try {
        await call('POST', `/connections/${c.id}/opened`, {});
      } catch (error) {
        skip((error as Error).message);
      }
    }
    // Straight to a system, or through a gateway that isn't Azure's, the Studio holds no sign-in. For a demo system, the
    // person's own will do.
    const { scope } = settings.demos;
    const own = !isManaged(c.path) && !isPublished(c) && scope !== '' && c.signIn.scopes.includes(scope);
    const open = c.path === 'direct' && c.signIn.kind === 'none';
    if (!own && !open && !isPublished(c) && !isInAgent365(c)) return 'Ready';
    if (c.evidence.some((e) => e.kind === 'test' && e.result === 'pass')) return 'Works already';
    const look = exampleOf(part.system)?.proof ?? firstLook(await demoOf(part.system));
    if (!look) return 'Ready';
    say('Asking it a first question');
    const until = (order.patience ?? 5) * 4;
    for (let i = 0; ; i++) {
      // A gateway can have names of its own for the tools.
      const body = { tool: demoTool(c, look.tool), args: look.args };
      const answer = await call<{ outcome: string; message: string; code: string; ms: number }>(
        'POST',
        `/connections/${c.id}/call`,
        body,
        own ? { 'x-system-token': await client.tokenFor(scope) } : undefined,
      );
      if (answer.outcome === 'ok') return `Answered a question in ${answer.ms.toLocaleString()} ms`;
      if (i >= until || answer.code === DATA_POLICY) throw new Error(answer.message);
      say('Waiting until your access works');
      await client.pause(15_000);
    }
  };

  // WIQD does one thing at a time, on somebody's PC. Meanwhile, the gateway can do its part.
  const lanes = [possible.filter((p) => !isManaged(p.path)), possible.filter((p) => isManaged(p.path))];
  const plugins = await wantedPlugins(order, possible, demoOf);
  for (const p of plugins)
    tasks.push({ id: `plugin/${p.name}`, kind: 'plugin', name: p.name, state: 'waiting', detail: '' });
  tell();
  await Promise.all(
    lanes.map(async (lane) => {
      for (const part of lane) await attempt(task(part.key), (say) => connect(part, say));
    }),
  );

  const bundle = async (wanted: RecipePlugin, say: (detail: string) => void): Promise<string> => {
    const missing = wanted.needs.filter((key) => !ready.has(key));
    if (missing.length) {
      const names = missing.map((key) => tasks.find((t) => t.id === key)?.name ?? key);
      skip(`Waits for ${listOf(names)}.`);
    }
    const keys = [...wanted.needs, ...wanted.likes].filter((key) => ready.has(key)).slice(0, 10);
    const ids = keys.map((key) => ready.get(key)!.id);
    const known = (await call<Plugin[]>('GET', '/plugins')).filter((p) => p.name === wanted.name);
    let plugin = known.find((p) => p.state !== 'withdrawn');
    if (!plugin && known.some((p) => order.own === true || workspace.plugins.includes(p.id))) {
      return 'Somebody took it out of Copilot, so it stays out';
    }
    if (plugin) {
      const mine = order.own === true || workspace.made.includes(plugin.id);
      await include({ plugins: [plugin.id], ...(order.own ? { made: [plugin.id] } : {}) });
      const { connections } = plugin;
      // Only what works since this run. A connection that somebody took out stays out.
      const fresh = possible.filter((p) => p.have?.state !== 'live').map((p) => ready.get(p.key)?.id);
      const late = ids.filter((id) => !connections.includes(id) && fresh.includes(id));
      if (mine && late.length) {
        const version = plugin.version.replace(/\d+$/, (n) => String(Number(n) + 1));
        plugin = await call<Plugin>('PUT', `/plugins/${plugin.id}`, {
          ...plugin,
          connections: [...connections, ...late].slice(0, 10),
          version,
        });
      } else if (plugin.state === 'deployed') {
        return 'You had it already';
      }
    } else {
      say('Putting it together');
      const input = await pluginInput(wanted, keys, order.parts, ready, demoOf);
      plugin = await call<Plugin>('POST', '/plugins', { ...input, connections: ids }, here);
    }
    say('Handing it to WIQD');
    const { id } = plugin;
    if (!(await inLine(id))) await call('POST', `/plugins/${id}/deploy`, {});
    await finished(id, say, 'WIQD brings it to Copilot');
    return 'In Copilot, for you';
  };
  for (const p of plugins) await attempt(task(`plugin/${p.name}`), (say) => bundle(p, say));

  return { workspace: await call<Workspace>('GET', `/workspaces/${workspace.id}`), tasks };
}

/** Whether somebody's PC does WIQD's work: it has some in hand, or asked for some in the last two minutes. */
async function helped(client: Client, jobs: Job[]): Promise<boolean> {
  if (jobs.some((j) => j.state === 'running')) return true;
  const { helper } = await client.call<{ helper: { seenAt: string } | null }>('GET', '/overview');
  return helper !== null && Date.now() - Date.parse(helper.seenAt) < 120_000;
}

/** The plugins of an order, and one for each demo system when it asks for that. */
async function wantedPlugins(
  { plugins, each }: Order,
  parts: PlanPart[],
  demoOf: (id: string) => Promise<Demo>,
): Promise<RecipePlugin[]> {
  if (!each) return plugins;
  const more = [];
  for (const part of parts.filter((p) => !exampleOf(p.system))) {
    const demo = await demoOf(part.system);
    const { name, summary, description } = demoPlugin(demo, wayOf(part), '');
    more.push({ name, summary, description, needs: [part.key], likes: [], skills: [], own: true });
  }
  return [...plugins, ...more];
}

const wayOf = ({ have, path, inside, apim, vendor, registered }: PlanPart): DemoWay =>
  have
    ? {
        path: have.path,
        inside: have.system.reachable === 'private' || have.path === 'extended',
        apim: azureGateway(have)?.kind === 'api-management',
        vendor: (vendorOf(have) || undefined) as Vendor | undefined,
        registered: isRegistered(have),
      }
    : {
        path,
        inside: path === 'extended' || inside === true,
        apim: apim === true,
        vendor,
        registered: registered === true,
      };

/** Fills in a plugin: the instructions for the story first, then the ones that each system brings along. */
async function pluginInput(
  { name, summary, description, skills, own }: RecipePlugin,
  keys: string[],
  parts: PlanPart[],
  ready: Map<string, Connection>,
  demoOf: (id: string) => Promise<Demo>,
): Promise<Omit<PluginInput, 'connections'>> {
  const called = new Map(parts.map((p) => [p.key, ready.get(p.key)?.displayName ?? partName(p, p.name)]));
  const all = skills.map((s) => ({
    ...s,
    body: s.body.replace(/\{([a-z0-9/]+)\}/g, (_, key: string) => called.get(key) ?? key),
  }));
  if (own) {
    for (const key of keys) {
      const c = ready.get(key)!;
      const skill = c.demo ? (await demoOf(c.demo)).skill : draftSkill([c], c.slug);
      if (!all.some((s) => s.name === skill.name)) all.push(skill);
    }
  }
  return {
    name,
    summary,
    description,
    version: '1.0.0',
    publisher: MAKER,
    audience: { kind: 'me', groups: [] },
    skills: all.slice(0, 20),
  };
}

/**
 * Takes a workspace away, together with whatever was made only for it. Plugins go first, so that nothing in Copilot
 * points at a system that is gone. When something fails, the workspace stays, and somebody can try again.
 */
export async function takeDown(
  client: Client,
  workspace: Workspace,
  { connections, plugins }: { connections: Connection[]; plugins: Plugin[] },
  report: (detail: string) => void = () => undefined,
): Promise<void> {
  const call: Client['call'] = (...request) => client.call(...request);
  for (const p of plugins) {
    report(p.name);
    if (p.state === 'deployed') {
      await call('POST', `/plugins/${p.id}/withdraw`, {});
      for (let i = 0; ; i++) {
        const jobs = await call<Job[]>('GET', '/jobs');
        const job = jobs.find((j) => j.subjectId === p.id);
        if (!job || job.state === 'succeeded') break;
        if (job.state === 'failed' || job.state === 'cancelled') throw new Error(job.error || 'WIQD stopped.');
        if (job.state === 'queued' && !(await helped(client, jobs))) {
          throw new Error(`WIQD takes “${p.name}” out of Copilot. Open the Start-Studio window, then try again.`);
        }
        if (i > 200) throw new Error('WIQD took too long. The Studio shows where it stopped.');
        await client.pause(3000);
      }
    }
    await call('DELETE', `/plugins/${p.id}`);
  }
  for (const c of connections) {
    report(c.displayName);
    if (c.state !== 'draft' && c.state !== 'retired') await call('POST', `/connections/${c.id}/retire`, {});
    await call('DELETE', `/connections/${c.id}`);
  }
  await call('DELETE', `/workspaces/${workspace.id}`);
}
