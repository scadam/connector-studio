import {
  type ApiEntry,
  findEntries,
  guessEntries,
  isNamed,
  type McpEntry,
  type SystemEntry,
  type SystemList,
} from '@studio/core';
import mcpServers from '@studio/core/data/mcp-servers.json';
import restApis from '@studio/core/data/rest-apis.json';

// These lists are large. A page that only sometimes needs them imports this file when it does.
export const MCP = mcpServers as SystemList<McpEntry>;
export const API = restApis as SystemList<ApiEntry>;

/** The system that somebody picked from one of the lists. */
export const entryOf = (kind: 'mcp' | 'openapi', id: string): SystemEntry | undefined =>
  (kind === 'openapi' ? API : MCP).entries.find((e: SystemEntry) => e.id === id);

export interface Known {
  entry: SystemEntry;
  /** Which of the two lists it is in. */
  view: 'mcp' | 'api';
}

/**
 * Systems with this name, each only once: with the supplier's own server if there is one, otherwise with its API. When
 * none has the name, the words may be about a kind of work, such as "finance". Otherwise it's probably a typo.
 */
export function lookUp(text: string): Known[] {
  const about = <E extends SystemEntry>(list: E[]) => findEntries(list, { text });
  let [servers, apis] = [about(MCP.entries), about(API.entries)];
  if (!servers.length && !apis.length) {
    [servers, apis] = [guessEntries(MCP.entries, text), guessEntries(API.entries, text)];
  } else if ([...servers, ...apis].some((e) => isNamed(e, text))) {
    [servers, apis] = [servers.filter((e) => isNamed(e, text)), apis.filter((e) => isNamed(e, text))];
  }
  servers = servers.filter((e) => e.needs !== 'absent');
  const known = new Set(servers.map((e) => e.name));
  return [
    ...servers.map((entry): Known => ({ entry, view: 'mcp' })),
    ...apis.filter((e) => !known.has(e.name)).map((entry): Known => ({ entry, view: 'api' })),
  ];
}
