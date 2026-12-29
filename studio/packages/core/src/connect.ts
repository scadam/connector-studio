import { type Demo, demoName, demoSlug, type DemoSummary, type DemoWay } from './demos.ts';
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
 * Fills in connections to the demo systems and to the three examples, so that nobody has to.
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
    asks: d.asks.slice(0, 4).map((a) => a.text),
    screens: d.screens.map(({ title, count }) => ({ title, count })),
  };
};

/** Everything that a gateway can do for a new connection. */
export const protectionOn = (gateway: { kind: string; tier?: string } | null) =>
  gateway?.kind === 'api-management'
    ? { purview: 'off' as const, callsPerMinute: isSimple(gateway) ? 0 : 60 }
    : { purview: 'both' as const, callsPerMinute: 60 };

export interface DemoPlace {
  /** Where the demo runs, without its own part: `https://ca-demo-systems.example.com`. */
  host: string;
  /** Permission that it asks for. */
  scope: string;
  /** Publishes it, or only reads its tools when Microsoft's gateway is on the path. */
  gateway: Omit<AzureGateway, 'server' | 'namespace'> | OtherGateway | null;
}

/** Everything about a connection to a demo, ready to approve. The records are made up, so every tool starts on. */
export function connectDemo(d: Demo, way: DemoWay, place: DemoPlace, noDestructive = false): ConnectionInput {
  const tools = d.tools.map((t) => toTool(t));
  const { path, inside = path === 'extended' } = way;
  const gateway = place.gateway;
  return ConnectionInput.parse({
    displayName: demoName(d, way),
    description: `${d.about} A demo with made-up data.`,
    demo: d.id,
    system: {
      kind: 'mcp',
      url: `${place.host}/${d.id}/mcp`,
      publisher: 'Contoso',
      source: 'catalog',
      reachable: inside ? 'private' : 'internet',
    },
    path,
    gateway:
      gateway && (gateway.kind === 'other' ? gateway : { ...gateway, server: demoSlug(d.id, way), namespace: 'demo' }),
    signIn: {
      kind: 'entra',
      scopes: [place.scope],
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
      about: 'The same system, reached through a connection that Microsoft runs in Agent 365.',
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
