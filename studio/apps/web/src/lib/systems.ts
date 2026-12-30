import type { ApiEntry, McpEntry, SystemEntry, SystemList } from '@studio/core';
import mcpServers from '@studio/core/data/mcp-servers.json';
import restApis from '@studio/core/data/rest-apis.json';

// These lists are large. A page that only sometimes needs them imports this file when it does.
export const MCP = mcpServers as SystemList<McpEntry>;
export const API = restApis as SystemList<ApiEntry>;

/** The system that somebody picked from one of the lists. */
export const entryOf = (kind: 'mcp' | 'openapi', id: string): SystemEntry | undefined =>
  (kind === 'openapi' ? API : MCP).entries.find((e: SystemEntry) => e.id === id);
