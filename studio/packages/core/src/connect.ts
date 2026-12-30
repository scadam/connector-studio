import {
  builtName,
  builtUrl,
  plannedTool,
  READY_SERVERS_APP,
  readyPermission,
  registeredName,
  registeredUrl,
} from './agent365.ts';
import { type Demo, demoName, demoSlug, type DemoSummary, demoTool, type DemoWay } from './demos.ts';
import { type Example, exampleName } from './examples.ts';
import { toTool } from './fingerprint.ts';
import {
  type AzureGateway,
  ConnectionInput,
  isManaged,
  isOwnGateway,
  isSimple,
  type OtherGateway,
  type Tool,
} from './model.ts';

/*
 * Fills in connections to the demo systems and to the examples, so that nobody has to.
 */

export const summarize = (d: Demo): DemoSummary => {
  const { id, product, vendor, area, segment, about } = d;
  const tools = d.tools.map((t) => toTool(t));
  return {
    id,
    product,
    vendor,
    area,
    segment,
    about,
    reads: tools.filter((t) => t.access === 'read').length,
    changes: tools.filter((t) => t.access !== 'read').length,
    asks: d.asks.map(({ text, tool }) => ({ text, tool })),
    skill: d.skill.name,
    screens: d.screens.map(({ title, count }) => ({ title, count })),
  };
};

/** Everything that a gateway can do for a new connection. */
export const protectionOn = (gateway: { kind: string; tier?: string } | null) =>
  gateway?.kind === 'api-management'
    ? { purview: 'off' as const, callsPerMinute: isSimple(gateway) ? 0 : 60 }
    : { purview: 'both' as const, callsPerMinute: 60 };

export interface DemoPlace {
  /** Where the demo runs, or its gateway, without its own part: `https://ca-demo-systems.example.com`. */
  host: string;
  /** For a system that has to be registered: the tenant whose Agent 365 it goes to. */
  tenantId?: string;
  /** Permission that it asks for. */
  scope: string;
  /** Publishes it, or only reads its tools when Microsoft's gateway is on the path. */
  gateway: Omit<AzureGateway, 'server' | 'namespace'> | OtherGateway | null;
}

/** Everything about a connection to a demo, ready to approve. The records are made up, so every tool starts on. */
export function connectDemo(d: Demo, way: DemoWay, place: DemoPlace, noDestructive = false): ConnectionInput {
  const { path, inside = path === 'extended', registered = false } = way;
  const gateway = place.gateway;
  const tools = d.tools.map((t) => toTool({ ...t, name: demoTool({ demo: d.id, gateway }, t.name) }));
  const url = `${place.host}/${d.id}/mcp`;
  return ConnectionInput.parse({
    displayName: demoName(d, way),
    description: `${d.about} A demo with made-up data.`,
    demo: d.id,
    system: {
      kind: 'mcp',
      // Its number in Agent 365 is known once it is registered.
      url: registered ? registeredUrl(registeredName(d.id), place.tenantId ?? '') : url,
      publisher: 'Contoso',
      source: 'catalog',
      reachable: inside ? 'private' : 'internet',
      builtFrom: registered ? [{ id: d.id, kind: 'mcp', name: d.product, ref: url, accounts: ['work'] }] : [],
    },
    path,
    gateway:
      gateway && (gateway.kind === 'other' ? gateway : { ...gateway, server: demoSlug(d.id, way), namespace: 'demo' }),
    signIn: {
      kind: 'entra',
      // A registered system gets a permission of its own at Agent 365.
      scopes: registered ? [] : [place.scope],
      evidence: ['Microsoft Entra ID is its sign-in service, so people use their work account.'],
    },
    tools: tools.map((t) => ({ ...t, enabled: !(noDestructive && t.access === 'destructive') })),
    protection: protectionOn(gateway),
    business: {
      purpose: `Shows what people could ask of ${d.product} in Copilot. Every record is made up.`,
      dataClass: 'general',
    },
  });
}

/** What sets a connection to an example apart from others to the same one. */
function variantOf({ path, inside, apim }: DemoWay): { about: string; purpose: string; tail: string } {
  if (path === 'extended') {
    return {
      about: "The same private system, reached from Cowork's environment. Nothing faces the internet.",
      purpose: 'Shows how Cowork reaches a system when nothing may face the internet.',
      tail: 'complete',
    };
  }
  if (path === 'managed') {
    return {
      about: 'The same system, through a connection that Microsoft runs. WIQD made it.',
      purpose: 'Shows a connection that needs nothing in Azure.',
      tail: 'a365',
    };
  }
  if (apim) {
    return {
      about: "The same system, through an API Management instance that Agent 365 doesn't know.",
      purpose: 'Shows what a gateway does by itself, without Agent 365.',
      tail: 'apim',
    };
  }
  if (inside) {
    return {
      about: 'The same system on a private network. It has no public address at all.',
      purpose: 'Shows how people reach a system that is not on the internet.',
      tail: 'private',
    };
  }
  return { about: '', purpose: '', tail: '' };
}

/** Everything about a connection to an example, ready to approve. */
export function connectExample(
  e: Example,
  way: DemoWay,
  place: {
    url: string;
    specUrl: string;
    /** Permission that it asks for. Empty when anybody may use it. */
    scope: string;
    gateway: Omit<AzureGateway, 'server' | 'namespace'> | null;
    tools: Tool[];
  },
): ConnectionInput {
  const { path } = way;
  const { gateway } = place;
  const { about, purpose, tail } = variantOf(way);
  const inside = path === 'extended' || (isOwnGateway(path) && way.inside === true);
  return ConnectionInput.parse({
    displayName: exampleName(e, way),
    description: about || e.about,
    path,
    system: {
      kind: e.kind,
      url: place.url,
      specUrl: place.specUrl,
      publisher: e.publisher,
      source: 'url',
      reachable: inside ? 'private' : 'internet',
    },
    gateway: gateway && {
      ...gateway,
      server: 'example',
      // A tool's name starts with this, so two connections to the same system can be told apart.
      namespace: tail && tail !== 'apim' ? tail : `${tail}${e.namespace}`,
    },
    signIn:
      e.signIn === 'entra'
        ? {
            kind: 'entra',
            scopes: [place.scope],
            evidence: ['Microsoft Entra ID is its sign-in service, so people use their work account.'],
          }
        : { kind: 'none' },
    tools: place.tools.map((t) => {
      // The customer's own gateway passes on text only, so tools that need an interactive view stay off there.
      const fits = !isOwnGateway(path) || t.view === 'none';
      return { ...t, enabled: e.also.includes(t.name) || (t.access === 'read' && fits) };
    }),
    protection: protectionOn(gateway),
    business: {
      purpose: purpose || e.purpose,
      // Purview can't read what passes Microsoft's gateway or API Management, so confidential data has no place there.
      dataClass:
        (isManaged(path) || gateway?.kind === 'api-management') && e.dataClass === 'confidential'
          ? 'general'
          : e.dataClass,
    },
  });
}

/**
 * A connection to an example that only Microsoft's own gateway has: a ready-made connector, or a server that has to be
 * built first. Its tools are read as soon as the person may use it.
 */
export function connectAtMicrosoft(e: Example, environment: string, slug: string): ConnectionInput {
  const { builtFrom = [], tools = [] } = e;
  const url = e.url || builtUrl(environment, builtName(slug));
  return ConnectionInput.parse({
    displayName: e.name,
    description: e.about,
    path: 'managed',
    system: { kind: 'mcp', url, publisher: e.publisher, source: 'connectors', reachable: 'internet', builtFrom },
    signIn: {
      kind: 'entra',
      // The permission of a server that has to be built first is known once it has an app.
      scopes: e.url ? [`${READY_SERVERS_APP}/${readyPermission(e.url)}`] : [],
      evidence: ['Agent 365 wants to know who asks, so people use their work account.'],
    },
    tools: tools.map(({ name, title, description, access, from }) => {
      const [id = '', ...action] = from.split('/');
      return plannedTool(
        builtFrom.find((p) => p.id === id)!,
        { id: action.join('/'), title, description, access },
        name,
      );
    }),
    protection: protectionOn(null),
    business: { purpose: e.purpose, dataClass: e.dataClass },
  });
}
