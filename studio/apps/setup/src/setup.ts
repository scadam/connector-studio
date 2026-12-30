import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Connection } from '@studio/core';
import { Fixable, messageOf } from '../../../packages/microsoft/src/index.ts';
import { type Account, Azure } from './azure.ts';
import { extend, retract, missingForExtended } from './cowork.ts';
import {
  build,
  callLog,
  connectTelemetry,
  deploy,
  ensureGroup,
  type Existing,
  type Extension,
  findFormer,
  findStudios,
  formerId,
  holdsForeignStudio,
  IMAGES,
  note,
  noteExtension,
  type Operation,
  registerServices,
  releaseApiManagement,
  removeFormer,
  removeGroup,
  retainedVault,
  TAG,
  vendorGateways,
} from './deploy.ts';
import {
  allowManaged,
  allowReports,
  disallowManaged,
  ensureApps,
  finishApps,
  isGlobalAdministrator,
  removeApps,
  removeFormerApp,
} from './entra.ts';
import { type Choice, DEFAULT_CHOICE, HOME, load, save, suffixFor } from './home.ts';
import {
  clear,
  createStandardDemo,
  DEMO,
  deploymentOf,
  handOver,
  hasStandardDemo,
  StudioApi,
  welcome,
} from './hosted.ts';
import {
  acceptWiqdTerms,
  azVersion,
  findWiqd,
  installAz,
  installWiqd,
  openBrowser,
  openWindow,
  ownerOfSignIn,
  wiqdTermsAccepted,
} from './tools.ts';

export type Stage = 'prepare' | 'sign-in' | 'choose' | 'build' | 'ready' | 'remove';
export type TileState = 'waiting' | 'working' | 'done' | 'warning' | 'failed';

export interface Tile {
  id: string;
  title: string;
  state: TileState;
  detail: string;
}

export interface View {
  stage: Stage;
  /** What the person is waiting for, so the right button can show it. */
  busy: string;
  error: { message: string; fix: string } | null;
  pc: { az: string; wiqd: string; terms: boolean; checked: boolean };
  azure: Account | null;
  /** Whether the account can do everything setup needs. Null until known. */
  administrator: boolean | null;
  /** WIQD's own sign-in, which the Studio gets. `until` is set when the Studio has one already. */
  wiqd: { account: string; until: string; skipped: boolean };
  subscriptions: { id: string; name: string; owner: boolean }[];
  regions: { id: string; name: string }[];
  choice: Choice;
  /** Why this PC can't join Cowork's environment to the network. Empty when it can. */
  missingForExtended: string;
  /** Options that Azure has now, by the names on the resource group. */
  added: string[];
  tiles: Tile[];
  startedAt: number;
  finishedAt: number;
  /** Things that didn't work but didn't stop setup. */
  problems: string[];
  studioUrl: string;
  /** The demo that this run created, so the Studio opens with its story. */
  workspace: string;
  /** True when an earlier setup in this resource group didn't finish. */
  unfinished: boolean;
  log: string;
}

interface Base {
  registryName: string;
  registryServer: string;
  pullIdentityId: string;
  appIdentityId: string;
  appIdentityClientId: string;
  appIdentityPrincipalId: string;
  demoIdentityId: string;
  demoIdentityClientId: string;
  demoIdentityPrincipalId: string;
  gatewayIdentityClientId: string;
  gatewayIdentityPrincipalId: string;
  cosmosEndpoint: string;
  vaultUrl: string;
  logWorkspaceId: string;
  insightsId: string;
  environmentId: string;
  environmentDomain: string;
  privateEnvironmentId: string;
  privateEnvironmentDomain: string;
  gatewayId: string;
  gatewayName: string;
  gatewayPrincipalId: string;
  gatewayHost: string;
}

interface Running {
  studioUrl: string;
  demoUrl: string;
  demoPrivateUrl: string;
}

type Say = (detail: string) => void;

/** Which tile shows the progress of each kind of Azure resource. */
const tileFor = ({ type, name }: Operation): string => {
  if (/managedEnvironments$/i.test(type)) return name.includes('private') ? 'private-hosting' : 'hosting';
  if (/aigateways/i.test(type)) return 'gateway';
  if (/ApiManagement\/service/i.test(type)) return 'apim';
  if (/DocumentDB/i.test(type) || /cosmos|documents\.azure/i.test(name)) return 'data';
  if (/ContainerRegistry/i.test(type)) return 'registry';
  if (/OperationalInsights|Insights\/components/i.test(type)) return 'logs';
  if (/Microsoft\.Network/i.test(type)) return 'network';
  return '';
};

const LOG = join(HOME, 'setup.log');

export class Setup {
  readonly azure = new Azure(HOME);
  /** Only in memory, and only until the Studio has it. */
  private signIn = '';
  private readonly view: View = {
    stage: 'prepare',
    busy: '',
    error: null,
    pc: { az: '', wiqd: '', terms: false, checked: false },
    azure: null,
    administrator: null,
    wiqd: { account: '', until: '', skipped: false },
    subscriptions: [],
    regions: [],
    choice: load<Choice>('choice.json', DEFAULT_CHOICE),
    missingForExtended: missingForExtended(),
    added: [],
    tiles: [],
    startedAt: 0,
    finishedAt: 0,
    problems: [],
    studioUrl: '',
    workspace: '',
    unfinished: false,
    log: LOG,
  };
  private studios: Existing[] = [];

  snapshot(): View {
    return this.view;
  }

  private log(line: string): void {
    mkdirSync(HOME, { recursive: true });
    appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`);
  }

  /** Runs one action at a time and turns any failure into something the page can show. */
  private async act(name: string, work: () => Promise<void>): Promise<void> {
    if (this.view.busy) return;
    this.view.busy = name;
    this.view.error = null;
    try {
      await work();
    } catch (error) {
      this.fail(error);
    } finally {
      this.view.busy = '';
    }
  }

  private fail(error: unknown): void {
    const fix = error instanceof Fixable ? error.fix : '';
    this.view.error = { message: messageOf(error), fix };
    this.log(`problem: ${messageOf(error)}`);
  }

  // ---- Getting ready ----------------------------------------------------------------------------------------------

  check(): Promise<void> {
    return this.act('check', () => this.look());
  }

  private async look(): Promise<void> {
    const { view } = this;
    const [az, tool] = await Promise.all([azVersion().catch(() => ''), findWiqd().catch(() => null)]);
    const terms = tool ? await wiqdTermsAccepted() : false;
    view.pc = { az, wiqd: tool?.version ?? '', terms, checked: true };
    view.missingForExtended = missingForExtended();
    view.azure = az ? await this.azure.account() : null;
    if (view.azure) await this.explore();
    this.moveOn();
  }

  /** Works out which step the person needs next. */
  private moveOn(): void {
    const { view } = this;
    const { account, skipped } = view.wiqd;
    if (view.stage === 'build' || view.stage === 'remove') return;
    if (view.studioUrl && account) view.stage = 'ready';
    else if (!view.pc.az) view.stage = 'prepare';
    else if (!view.azure || !(account || skipped)) view.stage = 'sign-in';
    else view.stage = view.studioUrl ? 'ready' : 'choose';
  }

  install(): Promise<void> {
    return this.act('install', async () => {
      if (!this.view.pc.az) await installAz();
      await this.look();
    });
  }

  /** The person has agreed to WIQD's terms on the page. */
  getWiqd(): Promise<void> {
    return this.act('get-wiqd', async () => {
      if (!this.view.pc.wiqd) await installWiqd();
      await acceptWiqdTerms();
      this.view.pc = { ...this.view.pc, wiqd: (await findWiqd())?.version ?? '', terms: true };
    });
  }

  skipWiqd(): Promise<void> {
    return this.act('skip', async () => {
      this.view.wiqd.skipped = true;
      this.moveOn();
    });
  }

  /**
   * WIQD makes a sign-in for pipelines only in a window of its own, and only after a person has said yes there. The person
   * then copies it to the page.
   */
  openWiqd(): Promise<void> {
    return this.act('open-wiqd', async () => {
      const command = await findWiqd();
      const tenant = this.view.azure?.tenantId;
      if (!command || !tenant) throw new Fixable('Sign in to Azure first.');
      openWindow("WIQD's sign-in for the Studio", command, [
        'auth',
        'token',
        'get',
        '--tenant',
        tenant,
        '--show-token',
      ]);
    });
  }

  /** Tries what the person copied from that window. */
  takeWiqd(text: string): Promise<void> {
    return this.act('take-wiqd', async () => {
      // A window can break a long text into lines.
      const signIn = text.replace(/\s+/g, '');
      if (signIn.length < 200) throw new Fixable('That is too short.', 'Copy the whole text from the window.');
      this.view.wiqd.account = await ownerOfSignIn(signIn, this.azure.tenantId);
      this.signIn = signIn;
      this.moveOn();
    });
  }

  signInAzure(tenant: string): Promise<void> {
    return this.act('azure', async () => {
      this.choose({ tenant: tenant.trim() });
      await this.azure.signIn(tenant.trim());
      await this.look();
      if (!this.view.azure) throw new Fixable("Azure didn't accept the sign-in. Try again.");
    });
  }

  signOut(): Promise<void> {
    return this.act('sign-out', async () => {
      await this.azure.signOut();
      this.signIn = '';
      Object.assign(this.view, {
        wiqd: { account: '', until: '', skipped: false },
        azure: null,
        administrator: null,
        subscriptions: [],
        studioUrl: '',
        stage: 'sign-in',
      });
    });
  }

  /** Reads what the account can see, and finds a Studio that already exists. */
  private async explore(): Promise<void> {
    const { view, azure } = this;
    view.administrator = await isGlobalAdministrator(azure).catch(() => null);
    type Item = { subscriptionId: string; displayName: string; state: string };
    const enabled = (await azure.all<Item>('/subscriptions', '2022-12-01')).filter((s) => s.state === 'Enabled');
    view.subscriptions = await Promise.all(
      enabled.map(async (s) => ({
        id: s.subscriptionId,
        name: s.displayName,
        owner: await this.owns(s.subscriptionId),
      })),
    );
    this.studios = await findStudios(
      azure,
      view.subscriptions.map((s) => s.id),
    );

    const { choice } = view;
    const mine = this.known();
    const known =
      mine ?? (view.subscriptions.some((s) => s.id === choice.subscriptionId) ? undefined : this.studios[0]);
    view.unfinished = Boolean(known && !known.url);
    view.added = known?.options ?? [];
    if (known) {
      this.choose({
        subscriptionId: known.subscriptionId,
        resourceGroup: known.resourceGroup,
        region: known.region,
        ...(known.options.length
          ? {
              privateSystem: known.options.includes('private'),
              extended: known.options.includes('extended'),
              apiManagement: known.options.includes('apim'),
              // It is newer than some Studios. Whoever wants the whole standard demo gets it with the next update.
              vendors: known.options.includes('vendors') || choice.vendors,
              managed: known.options.includes('managed'),
            }
          : {}),
      });
      if (known.url) {
        const api = await this.open(known.url);
        // Whoever took the standard demo away doesn't get it back with the next update.
        const standard = await hasStandardDemo(api);
        if (standard !== null) this.choose({ standard });
        const held = await deploymentOf(api);
        if (held?.ready) Object.assign(view.wiqd, { account: held.account, until: held.until });
      }
    } else if (!view.subscriptions.some((s) => s.id === choice.subscriptionId)) {
      this.choose({ subscriptionId: (view.subscriptions.find((s) => s.owner) ?? view.subscriptions[0])?.id ?? '' });
    }
    await this.readRegions();
  }

  private async owns(subscriptionId: string): Promise<boolean> {
    type Permission = { actions: string[]; notActions: string[] };
    const at = `/subscriptions/${subscriptionId}/providers/Microsoft.Authorization/permissions`;
    const list = await this.azure.all<Permission>(at, '2022-04-01').catch(() => []);
    return list.some((p) => p.actions.includes('*') && !p.notActions.some((n) => /^Microsoft\.Authorization/i.test(n)));
  }

  private async readRegions(): Promise<void> {
    const { subscriptionId } = this.view.choice;
    if (!subscriptionId) return;
    type Provider = { resourceTypes: { resourceType: string; locations: string[] }[] };
    const at = `/subscriptions/${subscriptionId}/providers/Microsoft.ApiManagement`;
    const { resourceTypes } = await this.azure.arm<Provider>('GET', at, undefined, { api: '2021-04-01' });
    const names = resourceTypes.find((t) => t.resourceType.toLowerCase() === 'aigateways')?.locations ?? [];
    this.view.regions = names
      .map((name) => ({ id: name.toLowerCase().replace(/ /g, ''), name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The Studio that the choices point at, if there is one. */
  private known(): Existing | undefined {
    const { subscriptionId, resourceGroup } = this.view.choice;
    return this.studios.find((s) => s.subscriptionId === subscriptionId && s.resourceGroup === resourceGroup);
  }

  choose(change: Partial<Choice>): void {
    const next = { ...this.view.choice, ...change };
    const impossible = Boolean(this.view.missingForExtended) && !this.known()?.extension;
    // Microsoft's gateway is a second way to the private system, so neither choice makes sense against the other.
    if (change.extended && !impossible) next.privateSystem = true;
    if (!next.privateSystem || impossible) next.extended = false;
    this.view.choice = next;
    save('choice.json', next);
  }

  // ---- The Studio is there ----------------------------------------------------------------------------------------

  private async open(url: string): Promise<StudioApi> {
    const config = (await (await fetch(`${url}/api/config`)).json()) as { clientId: string };
    const api = new StudioApi(this.azure, url, config.clientId);
    this.view.studioUrl = url;
    return api;
  }

  openStudio(): void {
    const { studioUrl, azure } = this.view;
    const first = this.view.workspace ? `?workspace=${this.view.workspace}` : '';
    // The part after # stays in the browser. It saves people with several accounts from picking one.
    if (studioUrl) openBrowser(`${studioUrl}/${first}${azure ? `#as=${encodeURIComponent(azure.upn)}` : ''}`);
  }

  /** Goes back to the choices, to add an option or bring everything up to date. */
  reconsider(): void {
    if (this.view.busy) return;
    this.view.error = null;
    this.view.stage = 'choose';
  }

  /** Leaves the choices without changing anything. */
  settle(): void {
    if (this.view.busy) return;
    this.view.error = null;
    this.view.stage = 'prepare';
    this.moveOn();
  }

  // ---- Building ---------------------------------------------------------------------------------------------------

  build(): Promise<void> {
    return this.act('build', async () => {
      const { view } = this;
      const { choice } = view;
      if (!/^[\w.()-]{1,89}[\w()-]$/.test(choice.resourceGroup)) {
        throw new Fixable('Use letters, numbers, hyphens and underscores for the resource group.');
      }
      const subscription = view.subscriptions.find((s) => s.id === choice.subscriptionId);
      if (!subscription) throw new Fixable('Choose a subscription.');
      if (!subscription.owner) throw new Fixable(`You need the Owner role on ${subscription.name}.`);
      if (view.administrator === false) throw new Fixable('Sign in as a Global Administrator of this tenant.');
      if (await holdsForeignStudio(this.azure, choice)) {
        throw new Fixable(
          `Another copy of the code set up the Studio in ${choice.resourceGroup}, with options that this one doesn't have.`,
          'Enter a different name for the resource group.',
        );
      }
      // It costs far more than the one that setup makes now, so it isn't left running.
      const dropping = Boolean(await findFormer(this.azure, choice).catch(() => null));

      const titles: [string, string][] = [
        ...(dropping ? ([['remove', 'The old API Management']] as [string, string][]) : []),
        ['services', 'Azure services'],
        ['apps', 'Sign-in apps'],
        ['network', 'Private network'],
        ['logs', 'Call log'],
        ['data', 'Database'],
        ['registry', 'Image store'],
        ['hosting', 'App hosting'],
        ...(choice.privateSystem ? ([['private-hosting', 'Private hosting']] as [string, string][]) : []),
        ...(choice.extended ? ([['extension', "Cowork's environment"]] as [string, string][]) : []),
        ['gateway', 'AI Gateway'],
        ...(choice.apiManagement ? ([['apim', 'API Management']] as [string, string][]) : []),
        ...(choice.vendors ? ([['vendors', 'Kong and LiteLLM']] as [string, string][]) : []),
        ['studio', 'The Studio'],
        ['system', 'Demo systems'],
        ['running', 'Apps and access'],
        ...(choice.standard ? ([['examples', 'Standard demo']] as [string, string][]) : []),
      ];
      Object.assign(view, {
        stage: 'build',
        tiles: titles.map(([id, title]) => ({ id, title, state: 'waiting', detail: '' })),
        startedAt: Date.now(),
        finishedAt: 0,
        problems: [],
        workspace: '',
      });
      this.log(`build: ${choice.resourceGroup} in ${choice.region}`);
      await this.everything(choice, dropping);
      view.finishedAt = Date.now();
      view.stage = 'ready';
      this.log(`ready after ${Math.round((view.finishedAt - view.startedAt) / 1000)} seconds`);
    });
  }

  private set(id: string, state: TileState, detail = ''): void {
    const tile = this.view.tiles.find((t) => t.id === id);
    if (!tile || (tile.state === state && tile.detail === detail)) return;
    if (tile.state !== state || detail) this.log(`${id}: ${state}${detail ? `, ${detail}` : ''}`);
    Object.assign(tile, { state, detail });
  }

  private async work<T>(id: string, run: (say: Say) => Promise<T>): Promise<T> {
    this.set(id, 'working');
    try {
      const result = await run((detail) => this.set(id, 'working', detail));
      this.set(id, 'done');
      return result;
    } catch (error) {
      this.set(id, 'failed', messageOf(error));
      throw error;
    }
  }

  /** For parts that people can live without: a problem is noted, and setup carries on. */
  private async tolerate<T>(id: string, run: (say: Say) => Promise<T>): Promise<T | null> {
    try {
      return await this.work(id, run);
    } catch (error) {
      this.set(id, 'warning', messageOf(error));
      this.view.problems.push(messageOf(error));
      return null;
    }
  }

  private async everything(choice: Choice, dropping: boolean): Promise<void> {
    const { azure, view } = this;
    const suffix = suffixFor(choice.subscriptionId, choice.resourceGroup);
    const tags = { app: TAG };

    // Nothing else starts before the resource group turned out to be the right one.
    const group = ensureGroup(azure, choice, suffix, (detail) => this.set('services', 'working', detail));
    const services = this.work('services', async (say) => {
      await group;
      await registerServices(azure, choice, say);
      if (choice.apiManagement) await releaseApiManagement(azure, choice, say);
    });
    const apps = group.then(() => this.work('apps', (say) => ensureApps(azure, suffix, say)));
    const dropped = dropping && this.work('remove', (say) => this.dropFormer(choice, suffix, apps, say));
    const base = services.then(() => this.base(choice, suffix, tags));
    const registry = `acrstudio${suffix}`;
    const images = services.then(() =>
      Promise.all([
        this.work('studio', (say) => build(azure, choice, registry, IMAGES.studio, say)),
        this.work('system', (say) => build(azure, choice, registry, IMAGES.demo, say)),
      ]),
    );
    // The demo systems need only the log's address, so they don't wait until the gateway may write to it.
    const target = base.then((b) => callLog(azure, b.insightsId, (detail) => this.set('logs', 'working', detail)));
    const calls = base.then((b) =>
      this.tolerate('logs', async (say) =>
        connectTelemetry(azure, await target, b.gatewayId, [b.gatewayPrincipalId, b.demoIdentityPrincipalId], say),
      ),
    );

    // The rest of the Studio works without it, so a problem here doesn't stop the build.
    const before = this.known()?.extension ?? null;
    const extension: Promise<Extension | null> = !choice.extended
      ? Promise.resolve(null)
      : base.then(async (b) => {
          const made = await this.tolerate('extension', async (say) => {
            // Another PC has the admin module. What it joined still works.
            if (before && view.missingForExtended) return before;
            const x = await extend(azure, choice, suffix, { tags, zone: b.privateEnvironmentDomain }, say);
            await noteExtension(azure, choice, x);
            return x;
          });
          return made ?? before;
        });

    const parts = Promise.all([base, apps, images, target.catch(() => null), extension]);
    const running = parts.then(([b, a, [studioImage, demoImage], log, x]) =>
      this.work('running', async (say) => {
        const version = studioImage.split(':')[1] ?? '';
        if (choice.vendors) this.set('vendors', 'working');
        const vendors = choice.vendors ? await vendorGateways(azure, choice, b.environmentDomain) : {};
        const result = await deploy<Running>(
          azure,
          choice,
          'apps',
          {
            location: choice.region,
            tags,
            registryServer: b.registryServer,
            pullIdentityId: b.pullIdentityId,
            appIdentityId: b.appIdentityId,
            appIdentityClientId: b.appIdentityClientId,
            demoIdentityId: b.demoIdentityId,
            demoIdentityClientId: b.demoIdentityClientId,
            environmentId: b.environmentId,
            environmentDomain: b.environmentDomain,
            privateEnvironmentId: b.privateEnvironmentId,
            privateEnvironmentDomain: b.privateEnvironmentDomain,
            studioImage,
            demoImage,
            demoName: DEMO.name,
            demoPrivateName: DEMO.privateName,
            tenantId: azure.tenantId,
            studioClientId: a.studio.appId,
            demoClientId: a.system.appId,
            exchangeClientId: a.exchange.appId,
            gatewayIdentityClientId: b.gatewayIdentityClientId,
            copilotClientId: a.copilot.appId,
            cosmosEndpoint: b.cosmosEndpoint,
            vaultUrl: b.vaultUrl,
            logWorkspaceId: b.logWorkspaceId,
            gatewayId: b.gatewayId,
            tracesEndpoint: log?.traces ?? '',
            extensionPolicyId: x?.policyId ?? '',
            coworkEnvironmentId: x?.environmentId ?? '',
            coworkRegion: x?.region ?? '',
            // Every tenant has one, and its name never changes. Servers that people build in Agent 365 live there.
            agentEnvironmentId: `Default-${azure.tenantId}`,
            managed: choice.managed,
            ...vendors,
            version,
          },
          (steps) => {
            const theirs = steps.filter((s) => /^ca-(kong|litellm)$/.test(s.name));
            if (theirs.length > 1 && theirs.every((s) => s.state === 'Succeeded')) this.set('vendors', 'done');
            const active = steps.find((s) => s.state !== 'Succeeded')?.name;
            if (active) say(`Starting ${active.replace(/^ca-/, '')}`);
          },
        );
        this.set('vendors', 'done');
        say('Finishing sign-in');
        await finishApps(azure, suffix, a, {
          studioUrl: result.studioUrl,
          studioIdentity: b.appIdentityPrincipalId,
          gatewayIdentity: b.gatewayIdentityPrincipalId,
        });
        await allowReports(azure, b.demoIdentityPrincipalId).catch((error: unknown) => {
          view.problems.push(`Reports to Microsoft Purview: ${messageOf(error)}`);
        });
        const api = new StudioApi(azure, result.studioUrl, a.studio.appId);
        await api.ready(version, say);
        await welcome(api);
        if (this.signIn) {
          say("Giving it WIQD's sign-in");
          const { until } = await handOver(api, this.signIn);
          view.wiqd.until = until;
          this.signIn = '';
        }
        return { x, result, api };
      }),
    );

    let agent365 = false;
    let extended = false;
    const finished = running.then(async ({ x, result, api }) => {
      view.studioUrl = result.studioUrl;
      extended = Boolean(x);
      // Both options need WIQD, and the permission to create connections that Microsoft runs.
      if ((choice.managed || x) && view.wiqd.account) {
        try {
          if (await allowManaged(azure)) await note(azure, choice, { wiqd: 'allowed' });
          agent365 = true;
        } catch (error) {
          view.problems.push(`Connections that Microsoft runs: ${messageOf(error)}`);
        }
      }
      if (!choice.standard) return;
      const made = await this.tolerate('examples', (say) => createStandardDemo(api, say));
      if (!made) return;
      view.workspace = made.workspace.id;
      if (made.problems.length) {
        this.set('examples', 'warning', made.problems.join(' '));
        view.problems.push(...made.problems);
      } else if (made.waiting) {
        this.set('examples', 'done', `${made.waiting} of its parts still wait`);
      }
    });

    // Everything gets the chance to finish, so the next attempt has less to do. Then the first real problem is shown.
    const all = await Promise.allSettled([services, apps, dropped, base, images, running, calls, finished]);
    const failure = all.find((r) => r.status === 'rejected');
    if (failure) throw failure.reason;
    view.added = [
      ...(choice.privateSystem ? ['private'] : []),
      ...(extended ? ['extended'] : []),
      ...(choice.apiManagement ? ['apim'] : []),
      ...(choice.vendors ? ['vendors'] : []),
      ...(choice.managed && agent365 ? ['managed'] : []),
      'studio',
    ];
    await note(azure, choice, { url: view.studioUrl, options: view.added.join(' ') });
    this.studios = await findStudios(
      azure,
      view.subscriptions.map((s) => s.id),
    );
  }

  /** Retires the connections that use it first, so nothing in the Studio points at something that is gone. */
  private async dropFormer(choice: Choice, suffix: string, apps: Promise<unknown>, say: Say): Promise<void> {
    const { azure, view } = this;
    if (view.studioUrl) {
      const api = await this.open(view.studioUrl);
      const id = formerId(choice).toLowerCase();
      for (const c of await api.call<Connection[]>('GET', '/connections')) {
        const its = c.gateway && c.gateway.kind !== 'other' ? c.gateway.id.toLowerCase() : '';
        if (c.state === 'retired' || its !== id) continue;
        say(`Retiring ${c.displayName}`);
        await api.call('POST', `/connections/${c.id}/retire`, {});
      }
    }
    await removeFormer(azure, choice, say);
    // Both work on the same apps, so one has to wait for the other.
    await apps;
    await removeFormerApp(azure, suffix);
  }

  private async base(choice: Choice, suffix: string, tags: Record<string, string>): Promise<Base> {
    const mine = ['network', 'logs', 'data', 'registry', 'hosting', 'private-hosting', 'gateway', 'apim'];
    for (const id of mine) this.set(id, 'working');
    try {
      const result = await deploy<Base>(
        this.azure,
        choice,
        'base',
        {
          location: choice.region,
          suffix,
          tags,
          privateSystem: choice.privateSystem,
          apiManagement: choice.apiManagement,
          recoverVault: await retainedVault(this.azure, choice, suffix),
          contactEmail: this.view.azure?.upn ?? '',
        },
        (steps) => {
          for (const id of mine) {
            const its = steps.filter((s) => tileFor(s) === id);
            if (id !== 'logs' && its.length && its.every((s) => s.state === 'Succeeded')) this.set(id, 'done');
            if (its.some((s) => s.state === 'Failed')) this.set(id, 'failed');
          }
        },
      );
      for (const id of mine) if (id !== 'logs') this.set(id, 'done');
      return result;
    } catch (error) {
      const open = this.view.tiles.filter((t) => mine.includes(t.id) && t.state === 'working');
      const failed = this.view.tiles.some((t) => mine.includes(t.id) && t.state === 'failed');
      for (const [i, tile] of open.entries()) this.set(tile.id, !failed && i === 0 ? 'failed' : 'waiting');
      throw error;
    }
  }

  // ---- Removing ---------------------------------------------------------------------------------------------------

  remove(confirmation: string): Promise<void> {
    return this.act('remove', async () => {
      const { view, azure } = this;
      const { choice } = view;
      if (confirmation.trim() !== choice.resourceGroup) {
        throw new Fixable(`Enter ${choice.resourceGroup} to confirm.`);
      }
      const suffix = suffixFor(choice.subscriptionId, choice.resourceGroup);
      const known = this.known();
      Object.assign(view, {
        stage: 'remove',
        startedAt: Date.now(),
        finishedAt: 0,
        problems: [],
        tiles: [
          { id: 'microsoft', title: 'Plugins, and systems in Agent 365', state: 'waiting', detail: '' },
          { id: 'azure', title: 'Everything in Azure', state: 'waiting', detail: '' },
          { id: 'apps', title: 'Sign-in apps', state: 'waiting', detail: '' },
        ],
      });
      this.log(`remove: ${choice.resourceGroup}`);
      const url = view.studioUrl;
      // The Studio itself knows what it has made at Microsoft, and takes it back.
      await this.tolerate('microsoft', async (say) => {
        if (url) await clear(await this.open(url), say);
      });
      const apps = Promise.withResolvers<void>();
      const work = this.work('azure', async (say) => {
        await retract(azure, choice, suffix, say);
        await removeGroup(azure, choice, say, apps.resolve);
        await retainedVault(azure, choice, suffix);
      });
      // The group may refuse to go. Then the apps have to stay as well.
      await Promise.race([apps.promise, work]);
      await Promise.all([
        work,
        this.work('apps', async () => {
          await removeApps(azure, suffix);
          if (known?.allowedWiqd) await disallowManaged(azure);
        }),
      ]);
      this.studios = this.studios.filter((s) => s !== known);
      view.studioUrl = '';
      view.unfinished = false;
      view.added = [];
      view.finishedAt = Date.now();
      view.stage = 'choose';
      this.log(`removed after ${Math.round((view.finishedAt - view.startedAt) / 1000)} seconds`);
    });
  }
}
