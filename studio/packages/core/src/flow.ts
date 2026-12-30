import { COPILOT_PARTS, gatewayName } from './facts.ts';
import { type Identity, identityOf } from './identity.ts';
import {
  azureGateway,
  type Connection,
  type ConnectionInput,
  isInAgent365,
  isInside,
  isMade,
  isManaged,
  isOwnGateway,
  isPublished,
  methodOf,
} from './model.ts';
import { listOf, nameParts } from './words.ts';

export type Zone = 'person' | 'microsoft365' | 'azure' | 'own' | 'network' | 'outside';

export interface FlowNode {
  id: string;
  label: string;
  detail: string;
  /** Said below the name instead of the zone, where that says more. */
  place?: string;
  zone: Zone;
  icon: 'person' | 'copilot' | 'gateway' | 'agent365' | 'environment' | 'shield' | 'server' | 'api';
}

export interface FlowLink {
  from: string;
  to: string;
  /** What travels along this link and who it is sent as. */
  label: string;
}

export interface Flow {
  nodes: FlowNode[];
  links: FlowLink[];
  /** Who the business system sees when a tool runs. */
  identity: Identity;
}

export const ZONE_LABEL: Record<Zone, string> = {
  person: 'Your people',
  microsoft365: 'Microsoft 365',
  azure: 'Your Azure',
  own: 'Run by you',
  network: 'Your private network',
  outside: 'On the internet',
};

type Subject = Pick<ConnectionInput, 'displayName' | 'system' | 'path' | 'signIn' | 'protection' | 'gateway'>;

/** The four parts of Copilot in a sentence. */
export const ALL_PARTS = listOf(COPILOT_PARTS.map((p) => p.name));
export const ANY_PART = ALL_PARTS.replace(' and ', ' or ');
export const NOT_CERTAIN = 'Not certain in the other parts';

/** Why a connection is made for Cowork. Empty when Microsoft documents it for the other parts of Copilot too. */
export function onlyCowork(c: Pick<ConnectionInput, 'path' | 'signIn' | 'system'>): string {
  if (isInAgent365(c)) {
    return {
      connected: '',
      registered:
        "Microsoft doesn't list Copilot among the programs that may use a registered system yet. In Cowork it worked.",
      composed: "Microsoft doesn't say yet which parts of Copilot may use a server that was built in Agent 365.",
      ready: 'Microsoft documents its connectors for Cowork, and not for the other parts yet.',
    }[methodOf(c)];
  }
  if (isMade(c) && c.system.kind === 'openapi') {
    return 'A REST API in a plugin is a developer preview, and Microsoft documents it for Cowork only.';
  }
  if (c.path === 'extended') {
    return "It is Cowork's own environment that joins your network, so the other parts may not reach it.";
  }
  if (c.path === 'direct' && c.signIn.kind === 'oauth-dynamic') {
    return 'The system wants every app to register itself, and Microsoft documents that for Cowork only.';
  }
  return '';
}

/** Describes the route of a tool call. The diagram on screen and the risk pack both come from this. */
export function describeFlow(c: Subject): Flow {
  const identity = identityOf(c);
  const only = onlyCowork(c) !== '';
  const host = URL.canParse(c.system.url) ? new URL(c.system.url).hostname : c.system.url;
  const known = isInAgent365(c);
  const method = methodOf(c);
  /** What stands behind a server that was built from one or more systems. */
  const parts = listOf(c.system.builtFrom.map((p) => p.name));
  const person: FlowNode = { id: 'person', label: 'Person', detail: 'Work account', zone: 'person', icon: 'person' };
  const copilot: FlowNode = {
    id: 'copilot',
    label: only ? 'Copilot Cowork' : 'Copilot',
    detail: only ? NOT_CERTAIN : ANY_PART,
    zone: 'microsoft365',
    icon: 'copilot',
  };
  const system: FlowNode = {
    id: 'system',
    // The route shows how the system is reached, so only its own name belongs here.
    label: nameParts(c.displayName).system || c.system.publisher || 'The system',
    detail: !known
      ? host
      : method === 'composed'
        ? (parts === nameParts(c.displayName).system ? 'Through its connector' : parts) || 'Its actions'
        : method === 'ready'
          ? 'Through its connector'
          : 'Its address is in Agent 365',
    // A server that was built from connectors runs at Microsoft. Only the systems behind it are elsewhere.
    ...(known && method === 'composed' ? { place: 'Built in Agent 365' } : {}),
    zone: isInside(c) ? 'network' : known && method === 'composed' ? 'microsoft365' : 'outside',
    icon: c.system.kind === 'openapi' ? 'api' : 'server',
  };
  const asWhom =
    identity.who === 'person' ? 'as the person' : identity.who === 'shared' ? 'as a service account' : 'no sign-in';

  const between: { node: FlowNode; label: string }[] = [];
  let last = `Tool call, ${asWhom}`;
  if (isOwnGateway(c.path)) {
    const azure = isPublished(c);
    const checked = azure && c.gateway?.kind !== 'api-management' && c.protection.purview !== 'off';
    between.push({
      node: {
        id: 'gateway',
        label: gatewayName(c.gateway),
        detail: azureGateway(c)?.name || (azure ? 'Your subscription' : 'Your own gateway'),
        ...(c.path === 'registered' ? { place: 'Known to Agent 365' } : {}),
        zone: azure ? 'azure' : 'own',
        icon: 'gateway',
      },
      label: 'Tool call, as the person',
    });
    if (checked) {
      const detail = {
        off: '',
        arguments: 'Check what is sent',
        results: 'Check what returns',
        both: 'Check both ways',
      }[c.protection.purview];
      between.push({ node: shield('Purview and Defender', detail), label: 'Allow or stop' });
    }
  } else if (isManaged(c.path) && (known || c.path === 'managed')) {
    between.push({
      node: {
        id: 'agent365',
        label: "Microsoft's gateway",
        detail: known ? 'Agent 365 Tooling Gateway' : 'Connector service',
        place: known ? 'Agent 365' : 'Power Platform',
        zone: 'microsoft365',
        icon: 'agent365',
      },
      label: 'Tool call, as the person',
    });
    if (known && method !== 'ready') {
      between.push({ node: shield('Defender', 'Checks both ways'), label: 'Allow or stop' });
    }
  }
  if (c.path === 'extended') {
    between.push({
      node: {
        id: 'environment',
        label: known ? 'Your subnet' : "Cowork's environment",
        detail: known ? 'Lent to Microsoft' : 'Managed by Microsoft',
        zone: 'network',
        icon: 'environment',
      },
      label: 'Tool call, as the person',
    });
    last = `From a private address, ${asWhom}`;
  }

  const nodes = [person, copilot, ...between.map((b) => b.node), system];
  const labels = ['Asks in plain language', ...between.map((b) => b.label), last];
  return {
    nodes,
    links: labels.map((label, i) => ({ from: nodes[i]!.id, to: nodes[i + 1]!.id, label })),
    identity,
  };
}

const shield = (label: string, detail: string): FlowNode => ({
  id: 'purview',
  label,
  detail,
  zone: 'microsoft365',
  icon: 'shield',
});

/** The permission that a system with Microsoft Entra sign-in asks for, apart from those that every app has. */
export const systemScope = ({ scopes }: Pick<ConnectionInput['signIn'], 'scopes'>): string =>
  scopes.find((s) => !/^(openid|profile|email|offline_access)$/.test(s)) ?? '';

/** Whether a plugin names the address that the connection was made with, because nobody has to publish it first. */
export const isReady = (c: Pick<ConnectionInput, 'path' | 'gateway' | 'system'>): boolean =>
  c.path === 'direct' || isInAgent365(c) || (isOwnGateway(c.path) && !isPublished(c));

/** The address that goes into the plugin, once the connection has one. */
export const endpointOf = (c: Pick<Connection, 'path' | 'gateway' | 'system' | 'deployed'>): string =>
  isReady(c) ? c.system.url : (c.deployed?.endpoint ?? '');

/**
 * What Copilot calls, for people to read. A plugin names the system's own address for a connection that WIQD made, but
 * the call goes to Microsoft.
 */
export const calledByCopilot = (c: Pick<Connection, 'path' | 'gateway' | 'system' | 'deployed'>): string => {
  const made = isMade(c) && c.deployed;
  if (made) {
    return c.path === 'managed'
      ? "Microsoft's connector service, which calls the system"
      : "Cowork's environment, inside your network";
  }
  return endpointOf(c) || 'Not published yet';
};
