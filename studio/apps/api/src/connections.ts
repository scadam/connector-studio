import { randomUUID } from 'node:crypto';
import {
  acceptPending,
  approvalStatus,
  awaitsAdmin,
  azureGateway,
  callable,
  checkConnection,
  Connection,
  type ConnectionInput,
  count,
  discoverOpenApi,
  editedParts,
  type Evidence,
  fingerprint,
  hasChanges,
  isBuilt,
  isInAgent365,
  isInside,
  isMade,
  isOwnGateway,
  isOwnServer,
  isPublished,
  isRegistered,
  nameInAgent365,
  type Job,
  McpHttpError,
  McpRpcError,
  maySay,
  mergeScan,
  type NetworkTest,
  NO_TOKEN,
  NotReadyError,
  offWhereRefused,
  isReady,
  needsOpening,
  onlyCowork,
  openedTools,
  PATH_FACTS,
  recipeText,
  refuseTools,
  RESTING,
  type Scan,
  securityHash,
  selfApproval,
  slugify,
  SPREADING,
  statedAccess,
  subsetSpec,
  type Tool,
  toolTitle,
  USE_PERMISSION,
} from '@studio/core';
import type { User } from './auth.ts';
import type { CallOutcome, Cloud } from './cloud.ts';
import { conflict, forbidden, invalid, notFound, Problem } from './problem.ts';
import type { Store, Stored } from './store.ts';
import { person, type Workbench } from './workbench.ts';

type Item = Stored<'connection'>;

const DAY = 86_400_000;

/** What a person may have to add before a system shows its tools. It is used once and never stored. */
export interface Credentials {
  /** The person's own token for the system. */
  token?: string;
  /** The key or client secret that the gateway signs in with. */
  secret?: string;
}

/** How long new access may take to reach the gateway. The request itself has to end before four minutes are over. */
const PATIENCE = 150_000;

/**
 * Systems the Studio can't read directly are read through a second, inspection-only address on the gateway. Where
 * Microsoft's environment reaches into the network by itself, that address is there only while the Studio reads.
 */
const needsInspection = (c: ConnectionInput) =>
  (isPublished(c) || (c.path === 'extended' && !isInAgent365(c))) &&
  azureGateway(c)?.kind === 'ai-gateway' &&
  c.system.kind === 'mcp' &&
  (isInside(c) || c.signIn.kind !== 'none');

export class Connections {
  private readonly store: Store;
  private readonly cloud: Cloud;
  private readonly bench: Workbench;
  /** Where WIQD makes its connections. Empty when setup never needed to know. */
  private readonly coworkEnvironmentId: string;
  /** Says which of the Studio's own demo systems this is. */
  private readonly demoBehind: (system: ConnectionInput['system']) => string;
  /** When tests of each connection failed. A gateway stops calling a system after three failures in about a minute. */
  private readonly failures = new Map<string, number[]>();

  constructor(
    store: Store,
    cloud: Cloud,
    bench: Workbench,
    coworkEnvironmentId: string,
    demoBehind: Connections['demoBehind'],
  ) {
    this.coworkEnvironmentId = coworkEnvironmentId;
    this.store = store;
    this.cloud = cloud;
    this.bench = bench;
    this.demoBehind = demoBehind;
  }

  all(): Promise<Item[]> {
    return this.store.list('connection');
  }

  /**
   * Keeps two paths apart that differ in one thing: whether Agent 365 knows the gateway. An administrator changes that
   * outside the Studio, so it is taken over here whenever somebody looks at the gateways.
   */
  async know(registered: ReadonlyMap<string, boolean>): Promise<void> {
    for (const c of await this.all()) {
      const known = isOwnGateway(c.path) ? registered.get(azureGateway(c)?.id ?? '') : undefined;
      const path = known === undefined ? c.path : known ? 'registered' : 'gateway';
      // Somebody else may be saving it right now. Then the next look takes it over.
      if (path !== c.path) await this.store.put('connection', { ...c, path }).catch(() => undefined);
    }
  }

  async get(id: string): Promise<Item> {
    const item = await this.store.get('connection', id);
    if (!item) throw notFound('This connection');
    return item;
  }

  private async save(user: User, item: Item, action: string, detail = ''): Promise<Item> {
    const at = new Date().toISOString();
    const saved = await this.store.put('connection', { ...item, updatedBy: person(user), updatedAt: at });
    await this.bench.record(user, action, item.displayName, item.id, detail);
    return saved;
  }

  /** Without a wanted slug, the name decides what the connection is called in addresses. */
  async create(user: User, input: ConnectionInput, spec: string, wanted = ''): Promise<Item> {
    const taken = new Set((await this.all()).map((c) => c.slug));
    const base = wanted || slugify(input.displayName);
    let slug = base;
    for (let n = 2; taken.has(slug); n++) slug = `${base.slice(0, 36)}-${n}`;
    const at = new Date().toISOString();
    const item = Connection.parse({
      ...input,
      demo: this.demoBehind(input.system),
      gateway: named(input.gateway, slug),
      tools: input.tools.map(sealed),
      business: { ...input.business, owner: input.business.owner ?? person(user) },
      id: randomUUID(),
      slug,
      state: 'draft',
      createdBy: person(user),
      createdAt: at,
      updatedBy: person(user),
      updatedAt: at,
    });
    if (spec) await this.store.put('spec', { id: item.id, content: spec });
    return this.save(user, item, 'Created', PATH_FACTS[item.path].title);
  }

  async update(user: User, id: string, input: ConnectionInput, etag: string): Promise<Item> {
    const current = await this.get(id);
    if (current.state === 'retired') throw conflict('This connection is retired. Create a new one instead.');
    const known = new Map(current.tools.map((t) => [t.name, t]));
    const next: Item = {
      ...current,
      ...input,
      demo: this.demoBehind(input.system),
      // The published address must not move under plugins that already use it.
      gateway: named(input.gateway, current.slug),
      tools: input.tools.map((t) => {
        const was = known.get(t.name);
        if (was?.held) return { ...was, enabled: t.enabled };
        // One that was refused stays marked, also when somebody switches it on again, until it is approved.
        const mark = was && !(was.mark === 'new' && t.enabled) ? was.mark : '';
        return { ...sealed({ ...t, stated: was ? statedAccess(was) : t.stated }), mark };
      }),
      review: { state: 'none', by: null, at: null, comment: '' },
      ...(etag ? { etag } : {}),
    };
    if (isBuilt(next) && recipeText(next) !== recipeText(current)) next.lastScan = null;
    return this.save(user, next, 'Edited', editedParts(current, next));
  }

  async submit(user: User, id: string): Promise<Item> {
    const item = await this.get(id);
    await this.assertReady(item);
    const review = { state: 'waiting' as const, by: person(user), at: new Date().toISOString(), comment: '' };
    return this.save(user, { ...item, review }, 'Sent for approval');
  }

  async approve(user: User, id: string, comment: string): Promise<Item> {
    const item = await this.get(id);
    if (item.review.state !== 'waiting') throw conflict('Nothing is waiting for approval here.');
    await this.assertReady(item);
    const self = item.review.by?.id === user.id;
    await this.assertMayApprove(item, self);
    return this.save(
      user,
      {
        ...item,
        state: item.state === 'draft' ? 'approved' : item.state,
        // Whoever approves has seen every tool. None is new any more, and one that is on again isn't refused either.
        tools: item.tools.map((t) => (t.mark === 'new' || t.enabled ? { ...t, mark: '' } : t)),
        review: { state: 'none', by: null, at: null, comment: '' },
        approval: approvalFor(item, user, comment, self),
      },
      self ? 'Approved own work' : 'Approved',
      comment,
    );
  }

  async sendBack(user: User, id: string, comment: string): Promise<Item> {
    const item = await this.get(id);
    if (item.review.state !== 'waiting') throw conflict('Nothing is waiting for approval here.');
    if (!comment.trim()) throw invalid('Say what needs to change.');
    const review = { state: 'returned' as const, by: person(user), at: new Date().toISOString(), comment };
    return this.save(user, { ...item, review }, 'Asked for changes', comment);
  }

  async publish(user: User, id: string, secret: string): Promise<Item> {
    const item = await this.get(id);
    const status = approvalStatus(item);
    if (status !== 'valid') {
      throw conflict(
        {
          none: 'Get this approved before you publish it.',
          changed: 'This changed after approval. Send it for approval again.',
          expired: 'The approval has expired. Send it for approval again.',
        }[status],
      );
    }
    if (isMade(item)) {
      await this.bench.queue(user, 'connector.create', item.id, item.displayName);
      return this.get(id);
    }
    if (needsOpening(item)) throw conflict('Agent 365 has to get this server ready first.');
    let endpoint = item.system.url;
    if (isPublished(item)) {
      const spec = await this.approvedSpec(item);
      endpoint = await this.reach(() => this.cloud.publish(user, item, { mode: 'live', secret, spec }));
      if (needsInspection(item)) {
        await this.reach(() => this.cloud.publish(user, item, { mode: 'inspect', secret })).catch(() => undefined);
      }
    }
    const tools = callable(item.tools).map((t) => t.name);
    const next: Item = {
      ...item,
      state: 'live',
      deployed: { hash: securityHash(item), at: new Date().toISOString(), by: person(user), endpoint, tools },
    };
    const saved = await this.save(user, next, 'Published', endpoint).catch(async (error: unknown) => {
      // Somebody who left the page and came back may publish the same thing twice at once. Then both are done.
      const now = await this.get(id);
      if (now.state === 'live' && now.deployed?.hash === next.deployed?.hash) return now;
      throw error;
    });
    const title = `Published ${count(tools.length, 'tool')}`;
    const seen = isPublished(item)
      ? `${title}, confirmed at your gateway`
      : 'Ready for plugins, which call this address themselves';
    return this.confirm(user, saved, 'open', seen, `${title}. ${SPREADING}`, endpoint);
  }

  /** Waits until the gateway acts on a change, then keeps what was seen as evidence. */
  private async confirm(
    user: User,
    item: Item,
    expected: 'open' | 'closed',
    seen: string,
    unseen: string,
    detail = '',
  ): Promise<Item> {
    const [result, title] = {
      seen: ['pass', seen],
      unseen: ['info', unseen],
      'signed-out': ['fail', NO_TOKEN],
    }[isPublished(item) ? await this.cloud.settled(user, item, expected) : 'seen'] as [Evidence['result'], string];
    return this.keep(user, item.id, 'gateway', result, title, detail);
  }

  /** Adds to the evidence, even when someone else changes the connection at the same moment. */
  private async keep(
    user: User,
    id: string,
    kind: string,
    result: Evidence['result'],
    title: string,
    detail = '',
    patch: Partial<Item> = {},
  ): Promise<Item> {
    for (let attempt = 1; ; attempt++) {
      try {
        const item = { ...(await this.get(id)), ...patch };
        return await this.store.put('connection', withEvidence(item, user, kind, result, title.slice(0, 300), detail));
      } catch (error) {
        if (attempt === 10 || !(error instanceof Problem && error.status === 409)) throw error;
        await new Promise((r) => setTimeout(r, Math.random() * 40 * attempt));
      }
    }
  }

  /** Called when WIQD has created a connection that Microsoft runs. */
  async managedReady(user: User, id: string, made: { id: string; until: string }, detail: string): Promise<void> {
    const item = await this.get(id);
    const tools = callable(item.tools).map((t) => t.name);
    const next: Item = {
      ...item,
      state: 'live',
      reference: { ...made, hash: securityHash(item) },
      deployed: {
        hash: securityHash(item),
        at: new Date().toISOString(),
        by: person(user),
        endpoint: item.system.url,
        tools,
      },
    };
    const title =
      item.path === 'extended' ? "Created in Cowork's environment" : "Created at Microsoft's connector service";
    await this.save(user, withEvidence(next, user, 'publish', 'pass', title, detail), 'Published', made.id);
  }

  /** Has the helper get a server in Agent 365 ready: build or register it, and let the Studio use it. */
  async open(user: User, id: string): Promise<Job> {
    const item = await this.get(id);
    if (!isInAgent365(item) || !item.system.builtFrom.length) {
      throw invalid('Agent 365 only has to get servers ready that this Studio builds, registers or connects.');
    }
    if (isRegistered(item) && !needsOpening(item)) throw conflict('Agent 365 knows this system already.');
    if (isBuilt(item) && !callable(item.tools).length) throw invalid('Choose at least one action for this server.');
    return this.bench.queue(user, 'server.open', item.id, item.displayName);
  }

  /** Builds the server of a connection. The helper asks for this, because it does what comes before and after. */
  async build(user: User, id: string, connectors: Record<string, string>): Promise<{ appId: string }> {
    const item = await this.get(id);
    if (!isBuilt(item) || !isOwnServer(item.system.url)) throw invalid('This Studio only builds servers of its own.');
    const { appId } = await this.cloud.build(user, item, connectors);
    const signIn = { ...item.signIn, kind: 'entra' as const, scopes: [`${appId}/${USE_PERMISSION}`] };
    await this.save(user, { ...item, signIn }, 'Built in Agent 365', `${count(callable(item.tools).length, 'tool')}`);
    return { appId };
  }

  /** Keeps what the helper has registered. The tools are known from the system itself, so they aren't read again. */
  async registered(user: User, id: string, { name, appId }: { name: string; appId: string }): Promise<Item> {
    const item = await this.get(id);
    if (!isRegistered(item)) throw invalid('This Studio only registers systems that it made a connection for.');
    const next: Item = {
      ...item,
      system: { ...item.system, url: item.system.url.replace(/(?<=\/servers\/)[^/]+/, name) },
      signIn: { ...item.signIn, kind: 'entra', scopes: [`${appId}/${USE_PERMISSION}`] },
      lastScan: { at: new Date().toISOString(), via: 'server', added: [], removed: [], changed: [] },
    };
    const title = `Agent 365 took it in as ${name}. An administrator still has to approve it`;
    return this.save(user, withEvidence(next, user, 'open', 'info', title), 'Registered in Agent 365', name);
  }

  /** Reads the tools of a server that Agent 365 has made ready, or that an administrator has approved. */
  async opened(user: User, id: string): Promise<Item> {
    const item = await this.get(id);
    const listed = await this.cloud.registered(user, item);
    const built = isBuilt(item);
    // Whoever builds a server has chosen its tools already, and so has an example. Of any other, only what reads is on.
    const tools = item.tools.length ? openedTools(item.tools, listed) : offWhereRefused(listed, await this.all());
    const missing = built ? callable(item.tools).filter((t) => !listed.some((l) => l.name === t.name)) : [];
    if (missing.length) {
      throw new Problem(502, 'scan', `Agent 365 doesn't list ${missing.map(toolTitle).join(', ')} yet.`);
    }
    const lastScan: Scan = { at: new Date().toISOString(), via: 'gateway', added: [], removed: [], changed: [] };
    // Agent 365 may describe the tools of a registered system in its own way. They are still the ones that were approved.
    const next = { ...(isRegistered(item) ? keepApproval(item, { ...item, tools }) : { ...item, tools }), lastScan };
    const from = item.system.builtFrom.map((p) => p.name).join(', ');
    const title = built
      ? `Agent 365 built it from ${from}`
      : isRegistered(item)
        ? `An administrator approved it. Agent 365 lists ${count(listed.length, 'tool')}`
        : `Agent 365 lets this Studio use ${from}`;
    const saved = withEvidence({ ...next, pending: [] }, user, 'open', 'pass', title);
    return this.save(user, saved, isRegistered(item) ? 'Approved in Agent 365' : 'Made ready in Agent 365');
  }

  /** Has the helper run Microsoft's network test: from Cowork's environment, inside this tenant's network. */
  async startNetworkTest(user: User, id: string): Promise<Job> {
    const item = await this.get(id);
    if (item.path !== 'extended' || isInAgent365(item)) {
      throw invalid('Only a connection that WIQD made inside your network has this test.');
    }
    return this.bench.queue(user, 'network.test', item.id, item.displayName);
  }

  /** Keeps what the network test found, and says it in the evidence. */
  async networkTested(user: User, id: string, networkTest: NetworkTest): Promise<void> {
    const { from, found, tls, problem } = networkTest;
    const works = networkTest.connected && !problem;
    const title = works
      ? `Cowork's environment reached the system from ${from}, inside your network`
      : `Cowork's environment couldn't reach the system: ${problem || 'no connection'}`;
    const detail = found.length ? `Its name led to ${found.join(', ')}. ${tls}` : '';
    await this.keep(user, id, 'network', works ? 'pass' : 'fail', title, detail, { networkTest });
  }

  async pause(user: User, id: string): Promise<Item> {
    const item = await this.get(id);
    if (item.state !== 'live') throw conflict('Only a live connection can be paused.');
    if (!isPublished(item)) {
      const note = 'Paused in the Studio. Withdraw the plugins that already use it.';
      return this.save(user, withEvidence({ ...item, state: 'paused' }, user, 'pause', 'info', note), 'Paused', note);
    }
    await this.reach(() => this.cloud.adjust(user, item, { paused: true }));
    const saved = await this.save(user, { ...item, state: 'paused' }, 'Paused');
    return this.confirm(user, saved, 'closed', 'Paused. Your gateway refuses every call.', `Paused. ${SPREADING}`);
  }

  async resume(user: User, id: string): Promise<Item> {
    const item = await this.get(id);
    if (item.state !== 'paused') throw conflict("This connection isn't paused.");
    if (approvalStatus(item) !== 'valid') throw conflict('Get this approved again before you resume it.');
    if (isPublished(item)) await this.reach(() => this.cloud.adjust(user, item, { paused: false }));
    const saved = await this.save(user, { ...item, state: 'live' }, 'Resumed');
    return this.confirm(
      user,
      saved,
      'open',
      'Resumed. Calls get through again.',
      'Resumed. It can take another minute before calls get through.',
    );
  }

  async retire(user: User, id: string): Promise<Item> {
    const item = await this.get(id);
    const using = (await this.store.list('plugin')).filter((p) => p.state === 'deployed' && p.connections.includes(id));
    if (using.length)
      throw conflict(`Withdraw ${using.map((p) => p.name).join(', ')} first. People still use this connection there.`);
    if (isPublished(item) && (item.deployed || item.gateway)) await this.reach(() => this.cloud.unpublish(user, item));
    else if (needsInspection(item)) await this.cloud.unpublish(user, item).catch(() => undefined);
    await this.takeDown(user, item);
    return this.save(
      user,
      { ...item, state: 'retired', deployed: null, review: { ...item.review, state: 'none' } },
      'Retired',
      isMade(item) && item.reference && !this.coworkEnvironmentId
        ? `Still with Microsoft, unused: ${item.reference.id}`
        : '',
    );
  }

  /**
   * Removes what the Studio has made at Microsoft. A server that it built goes even if it isn't finished, because the
   * names of its tools would be taken for good.
   */
  private async takeDown(user: User, item: Item): Promise<void> {
    if (isBuilt(item) && isOwnServer(item.system.url)) {
      await this.cloud.demolish(user, item.system.url).catch(() => undefined);
    }
    // The rest takes an administrator, so the helper does it.
    const registered = isRegistered(item) && !needsOpening(item) ? nameInAgent365(item.system.url) : '';
    const made = isMade(item) && this.coworkEnvironmentId ? (item.reference?.id ?? '') : '';
    if (!registered && !made) return;
    await this.bench.queue(user, 'server.close', registered || made, item.displayName).catch((error: unknown) => {
      // The same work may be in line already.
      if (!(error instanceof Problem && error.status === 409)) throw error;
    });
  }

  async remove(user: User, id: string): Promise<void> {
    const item = await this.get(id);
    if (item.state !== 'draft' && item.state !== 'retired')
      throw conflict('Retire this connection before you delete it.');
    const open = isPublished(item) || needsInspection(item);
    if (open && item.state === 'draft') await this.cloud.unpublish(user, item).catch(() => undefined);
    if (item.state === 'draft') await this.takeDown(user, item);
    await this.store.remove('spec', id);
    await this.store.remove('spec', nextSpec(id));
    await this.store.remove('connection', id);
    await this.bench.record(user, 'Deleted', item.displayName, id);
  }

  /** Publishes the inspection address, where every tool is listed and none can run. */
  async startInspection(user: User, id: string, secret: string): Promise<void> {
    const item = await this.get(id);
    if (!isPublished(item)) throw invalid('Choose a gateway first. The Studio reads protected systems through it.');
    await this.reach(() => this.cloud.publish(user, item, { mode: 'inspect', secret }));
    await this.bench.record(user, 'Opened for inspection', item.displayName, id, 'Tools are listed. None can run.');
  }

  /** Reads the tools now and compares them with what was approved. Never widens access. */
  async scan(user: User, id: string, credentials: Credentials = {}): Promise<Item> {
    const item = await this.get(id);
    if (awaitsAdmin(item)) return this.opened(user, id);
    const { tools: current, via } = await this.readTools(user, item, credentials);
    const first = item.tools.length === 0;
    const { tools, pending, diff } = mergeScan(item.tools, current);
    const at = new Date().toISOString();
    const scan: Scan = { at, via, ...(first ? { added: [], removed: [], changed: [] } : diff) };
    // The first reading isn't a change, so its read-only tools keep the Studio's suggestion to switch them on.
    const began = first ? offWhereRefused(current, await this.all()) : tools;
    let next: Item = { ...item, tools: began, pending: first ? [] : pending, lastScan: scan };
    const changed = !first && hasChanges(diff);
    // A tool that is exactly what somebody approved again needs no new decision, but the gateway has to offer it again.
    const taken = item.tools.filter((t) => t.held && next.tools.some((n) => n.name === t.name && !n.held));
    let adjusted = false;
    if (changed || taken.length) {
      const offered = await this.offer(user, item, next, taken);
      adjusted = offered !== next;
      next = offered;
    }
    if (changed) {
      const parts = [
        diff.added.length && `${diff.added.length} new`,
        diff.changed.length && `${diff.changed.length} changed`,
        diff.removed.length && `${diff.removed.length} removed`,
      ].filter(Boolean);
      next = withEvidence(next, user, 'scan', 'info', `Tools changed: ${parts.join(', ')}`);
    }
    const names = taken.map(toolTitle).join(', ');
    if (taken.length) next = withEvidence(next, user, 'scan', 'info', `The supplier took its change back: ${names}`);
    const saved = await this.save(
      user,
      next,
      changed ? 'Found changed tools' : taken.length ? 'Found a change taken back' : 'Checked tools',
      taken.length
        ? `As approved again, and back in use: ${names}`
        : changed
          ? ''
          : `${count(current.length, 'tool')}, no change`,
    );
    if (!adjusted) return saved;
    return changed
      ? this.confirm(
          user,
          saved,
          'open',
          'Your gateway no longer offers the changed tools',
          `The changed tools are on hold. ${SPREADING}`,
        )
      : this.confirm(
          user,
          saved,
          'open',
          'Your gateway offers the tools again that are as approved',
          `The tools are back in use. ${SPREADING}`,
        );
  }

  /**
   * Has the gateway offer the tools that may be used now, if that differs from what it offers. An edit that nobody has
   * approved yet must not reach it this way, so then only tools count that it offered before, or that were decided about.
   */
  private async offer(user: User, item: Item, next: Item, decided: Tool[]): Promise<Item> {
    if (item.state !== 'live' || !isPublished(item) || !item.deployed) return next;
    const edited = approvalStatus(item) === 'changed';
    const known = new Set([...item.deployed.tools, ...decided.map((t) => t.name)]);
    const tools = next.tools.map((t) => (edited && !known.has(t.name) ? { ...t, enabled: false } : t));
    const names = callable(tools).map((t) => t.name);
    if ([...names].sort().join() === [...item.deployed.tools].sort().join()) return next;
    if (edited && item.gateway?.kind === 'api-management') {
      throw conflict('This connection was edited after its approval. Get it approved again first.');
    }
    await this.reach(() => this.cloud.adjust(user, { ...next, tools }, {}));
    return { ...next, deployed: { ...item.deployed, tools: names } };
  }

  /**
   * A reviewer decides about tools. The new version of a changed one goes back into use, or it is refused and stays
   * off. A new tool, or one that is in use, can be refused too. Without names, this is about every changed tool.
   */
  async settleTools(user: User, id: string, accepted: boolean, names: string[] = []): Promise<Item> {
    const item = await this.get(id);
    if (item.state === 'retired') throw conflict('This connection is retired, so nobody can use its tools.');
    const wanted = new Set(names.length ? names : item.pending.map((t) => t.name));
    const changed = item.pending.filter((t) => wanted.has(t.name));
    const about = accepted ? changed : item.tools.filter((t) => wanted.has(t.name));
    if (!about.length) throw conflict('Nothing is waiting for a decision here.');
    // Refusing only takes something away, so whoever made the connection may do that.
    await this.assertMayApprove(item, accepted && item.createdBy.id === user.id);
    const tools = accepted ? acceptPending(item.tools, changed) : refuseTools(item.tools, item.pending, wanted);
    let next: Item = { ...item, tools, pending: item.pending.filter((t) => !wanted.has(t.name)) };
    if (accepted) await this.assertAllowed(item, next);
    const waiting = await this.store.get('spec', nextSpec(id));
    if (waiting) {
      await this.store.put('spec', { id, content: waiting.content });
      await this.store.remove('spec', nextSpec(id));
    }
    const many = about.length > 1;
    const kind = changed.length === about.length ? 'changed tool' : 'tool';
    const words = `${accepted ? 'Accepted' : 'Refused'} ${many ? `${about.length} ${kind}s` : `a ${kind}`}`;
    next = await this.offer(user, item, next, accepted ? changed : []);
    next = keepApproval(item, next);
    const saved = await this.save(user, next, words, about.map(toolTitle).join(', '));
    if (item.state !== 'live' || !isPublished(item)) return saved;
    const seen = accepted
      ? `Accepted. Your gateway offers the new ${many ? 'versions' : 'version'}`
      : `Refused. Your gateway keeps ${many ? 'them' : 'it'} off`;
    return this.confirm(user, saved, 'open', `${seen}.`, `${seen}. ${SPREADING}`);
  }

  async call(
    user: User,
    id: string,
    name: string,
    args: Record<string, unknown>,
    confirmed: boolean,
    /** The person's own token for the system, for one that the Studio holds no sign-in for. It is used once. */
    token = '',
  ): Promise<CallOutcome> {
    const item = await this.get(id);
    const tool = item.tools.find((t) => t.name === name);
    if (!tool) throw invalid("This connection doesn't have that tool.");
    const allowed = tool.enabled && !tool.held;
    if (!allowed && !isPublished(item))
      throw invalid('Switch this tool on first. The Studio stops nothing on this path.');
    if (allowed && tool.access !== 'read' && !confirmed) throw invalid('Confirm that this may change data.');
    if (isPublished(item) && !item.deployed) throw conflict('Publish the connection first.');
    if (isReady(item) && !isInAgent365(item) && item.signIn.kind !== 'none' && !token) {
      throw invalid(
        `The Studio holds no sign-in for this system. Test it in ${onlyCowork(item) ? 'Cowork' : 'Copilot'}.`,
      );
    }
    if (isMade(item)) {
      throw invalid(
        item.path === 'managed'
          ? 'Microsoft runs this connection for each person. Test it in Copilot.'
          : "Cowork's environment runs this connection. Test it in Cowork.",
      );
    }
    const recent = (this.failures.get(id) ?? []).filter((at) => Date.now() - at < 70_000);
    if (isPublished(item) && item.gateway?.kind === 'ai-gateway' && item.system.kind === 'mcp' && recent.length >= 2) {
      throw conflict(
        'Two tests failed in the last minute. After a third, your gateway would stop calling this system for everyone. Wait a minute, then try again.',
      );
    }
    const outcome = await this.cloud.call(user, item, name, args, token);
    if (outcome.outcome === 'failed') this.failures.set(id, [...recent, Date.now()]);
    const title =
      outcome.outcome === 'ok'
        ? `${name} answered in ${outcome.ms} ms`
        : outcome.outcome === 'stopped'
          ? `${name} was stopped: ${outcome.message}`
          : `${name} failed: ${outcome.message}`;
    const expected = outcome.outcome === 'ok' ? allowed : outcome.outcome === 'stopped';
    await this.keep(user, id, 'test', outcome.message === RESTING ? 'info' : expected ? 'pass' : 'fail', title);
    return outcome;
  }

  private async readTools(
    user: User,
    item: Item,
    { token = '', secret = '' }: Credentials,
  ): Promise<{ tools: Tool[]; via: Scan['via'] }> {
    if (item.system.kind === 'openapi') {
      if (!item.system.specUrl)
        throw invalid("This API's description came from a file, so there is nowhere to look for changes.");
      const content = await this.cloud.document(item.system.specUrl);
      const { tools } = discoverOpenApi(content, item.system.specUrl);
      await this.store.put('spec', { id: nextSpec(item.id), content });
      return { tools, via: 'document' };
    }
    if (needsInspection(item)) {
      const tools =
        item.path === 'extended'
          ? await this.readInside(user, item, secret)
          : await this.reach(() => this.cloud.inspect(user, item));
      return { tools, via: 'gateway' };
    }
    if (isInAgent365(item)) return { tools: await this.cloud.registered(user, item), via: 'gateway' };
    const found = await this.cloud.discover(item.system.url, token);
    if (found.outcome === 'sign-in') {
      throw conflict(
        item.signIn.kind === 'entra'
          ? 'It wants you to sign in first. Open it, choose Tools, then Check now.'
          : "It shows its tools only to people who have an account there, so the Studio can't look for changes.",
      );
    }
    if (found.outcome !== 'ready') throw new Problem(502, 'scan', found.message);
    return { tools: found.tools, via: 'server' };
  }

  /**
   * Reads the tools of a system that no gateway publishes. Only a gateway can, through an address that lists them and runs
   * none. The gateway faces the internet, so that address is closed again, also when reading failed.
   */
  private async readInside(user: User, item: Item, secret: string): Promise<Tool[]> {
    const until = Date.now() + PATIENCE;
    try {
      await this.reach(() => this.cloud.publish(user, item, { mode: 'inspect', secret }));
      for (;;) {
        try {
          return await this.cloud.inspect(user, item);
        } catch {
          if (Date.now() > until) {
            throw new Problem(504, 'scan', "Your gateway couldn't reach this system in time. Try again in a minute.");
          }
          await new Promise((r) => setTimeout(r, 4000));
        }
      }
    } finally {
      await this.reach(() => this.cloud.unpublish(user, item));
    }
  }

  private async approvedSpec(item: Item): Promise<string> {
    if (item.system.kind !== 'openapi') return '';
    const spec = await this.store.get('spec', item.id);
    if (!spec) throw invalid('The API description is missing. Upload it again.');
    return JSON.stringify(
      subsetSpec(
        spec.content,
        callable(item.tools).map((t) => t.name),
        item.system.url,
      ),
    );
  }

  private async assertReady(item: Item): Promise<void> {
    const stops = checkConnection(item, await this.bench.rules()).filter((c) => c.level === 'stop');
    if (stops.length) {
      throw new Problem(400, 'not_ready', stops.map((s) => s.title).join('. '), { checks: stops });
    }
  }

  /** Accepting a change must not get around a rule, for example when a tool that only read things now deletes them. */
  private async assertAllowed(before: Item, after: Item): Promise<void> {
    const rules = await this.bench.rules();
    const stops = (c: Item) => checkConnection(c, rules).filter((k) => k.level === 'stop');
    const known = new Set(stops(before).map((k) => k.id));
    const broken = stops(after).find((k) => !known.has(k.id));
    if (broken) throw invalid(`Your rules don't allow this change. ${broken.title}. ${broken.detail}`.trim());
  }

  private async assertMayApprove(item: Item, self: boolean): Promise<void> {
    if (self && !selfApproval(item, await this.bench.rules())) {
      throw forbidden("You can't approve your own work. Ask another approver.");
    }
  }

  private async reach<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof NotReadyError) throw invalid(error.message);
      if (error instanceof McpHttpError || error instanceof McpRpcError) {
        throw new Problem(502, 'gateway', `Your gateway couldn't read this system. ${error.message}.`);
      }
      throw error;
    }
  }
}

export const nextSpec = (id: string) => `${id}-next`;

/** On an Azure gateway, a connection is called what its address says. */
const named = (gateway: ConnectionInput['gateway'], server: string): ConnectionInput['gateway'] =>
  gateway && gateway.kind !== 'other' ? { ...gateway, server } : gateway;

/**
 * The browser sends tools back, so their fingerprints are worked out again here instead of being trusted. And nobody
 * gets around a rule by calling a tool more harmless than its own server does.
 */
function sealed(tool: Tool): Tool {
  const stated = statedAccess(tool);
  const own = !stated || (tool.accessFrom === 'person' && maySay(tool, tool.access));
  return {
    ...tool,
    ...(own ? {} : { access: stated, accessFrom: 'server' }),
    stated,
    held: false,
    mark: '',
    fingerprint: fingerprint(tool),
  };
}

/**
 * For a decision that is about tools, not about the connection. Who approved that, and until when, stays as it is. So
 * does an approval that no longer counts, because of an edit.
 */
function keepApproval(before: Item, next: Item): Item {
  if (!before.approval || approvalStatus(before) === 'changed') return next;
  const hash = securityHash(next);
  return { ...next, approval: { ...before.approval, hash }, deployed: next.deployed && { ...next.deployed, hash } };
}

const approvalFor = (item: Item, user: User, comment: string, self: boolean) => {
  const at = new Date();
  return {
    hash: securityHash(item),
    by: person(user),
    at: at.toISOString(),
    until: new Date(at.getTime() + item.protection.reviewDays * DAY).toISOString(),
    comment,
    self,
  };
};

function withEvidence(
  item: Item,
  user: User,
  kind: string,
  result: Evidence['result'],
  title: string,
  detail = '',
): Item {
  const entry: Evidence = { at: new Date().toISOString(), by: user.name, kind, result, title, detail };
  return { ...item, evidence: [entry, ...item.evidence].slice(0, 60) };
}
