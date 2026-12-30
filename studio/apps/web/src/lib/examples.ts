import {
  AI_GATEWAY_COST,
  awaitsAdmin,
  type Connection,
  GATEWAY_FACTS,
  isExampleOf,
  METHOD_FACTS,
  type Option,
  PATH_FACTS,
  type Plugin,
  type Status,
} from '@studio/core';

/** The smallest plugin in Copilot that uses a connection. One that is about nothing else shows it best. */
export const pluginOf = (c: Connection, plugins: Plugin[]): Plugin | undefined =>
  plugins
    .filter((p) => p.state === 'deployed' && p.connections.includes(c.id))
    .sort((a, b) => a.connections.length - b.connections.length)[0];

/** The connection that shows an option best: a live one with a plugin of its own, then one that was tried. */
export function bestOf(option: Option, all: Connection[], plugins: Plugin[]): Connection | null {
  const proven = (c: Connection) =>
    c.evidence.some((e) => (e.kind === 'test' || e.kind === 'network') && e.result === 'pass');
  const worth = (c: Connection) =>
    (c.state === 'live' ? 8 : 0) +
    (pluginOf(c, plugins)?.connections.length === 1 ? 4 : 0) +
    (awaitsAdmin(c) ? 0 : 2) +
    (proven(c) ? 1 : 0);
  const mine = all.filter((c) => c.state !== 'retired' && isExampleOf(option, c));
  return mine.sort((a, b) => worth(b) - worth(a))[0] ?? null;
}

/** What somebody has to set up for an option, what it costs, and whether Microsoft has released it. */
export function aboutOption({ path, method, kind, api }: Option): {
  line: string;
  takes: string;
  bestFor: string;
  cost: string;
  status: Status;
  warning: string;
} {
  const facts = PATH_FACTS[path];
  const way = method && path === 'managed' ? METHOD_FACTS[method] : null;
  return {
    line: api
      ? 'The operations that you choose become tools. Nobody is asked, and no single call is recorded.'
      : (way?.line ?? facts.line),
    takes: way?.takes ?? (path === 'registered' && kind ? GATEWAY_FACTS[kind].how : facts.takes),
    bestFor: way?.bestFor ?? facts.bestFor,
    cost: kind === 'ai-gateway' ? AI_GATEWAY_COST.short : facts.cost,
    status: way?.status ?? facts.status,
    warning: way?.warning ?? facts.warning,
  };
}

/** Where somebody starts with an option. Ready-made and built servers begin with a connector. */
export const startOf = ({ method }: Option): string =>
  method === 'composed' || method === 'ready' ? '/systems?view=connectors' : '/connections?connect';
