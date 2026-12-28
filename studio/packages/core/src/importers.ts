import { parse } from 'yaml';
import { HttpsUrl, type Skill } from './model.ts';
import { readSkill } from './plugin.ts';

export interface ImportedServer {
  name: string;
  url: string;
  description: string;
  verdict: 'ready' | 'attention' | 'unsupported';
  reason: string;
}

export interface ImportResult {
  source: string;
  servers: ImportedServer[];
  skills: Skill[];
  /** Plugins that a marketplace file points to but doesn't contain. */
  references: { name: string; description: string; source: string }[];
  /** True when the file held keys or tokens. They are dropped, never kept. */
  secretsDropped: boolean;
  problems: string[];
}

type Json = Record<string, unknown>;
const object = (value: unknown): Json =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
const string = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const SECRET_NAME = /key|token|secret|authorization|password|credential|cookie/i;
const PLACEHOLDER = /^\s*(\$\{[^}]*\}|\$[A-Z_]+|<[^>]*>|Bearer\s+\$\{[^}]*\})\s*$/;

const empty = (source: string): ImportResult => ({
  source,
  servers: [],
  skills: [],
  references: [],
  secretsDropped: false,
  problems: [],
});

function readServer(name: string, value: unknown, result: ImportResult): void {
  const server = object(value);
  const url = string(server.url) || string(server.serverUrl) || string(server.httpUrl);
  const type = string(server.type).toLowerCase();
  const description = string(server.description).slice(0, 1000);
  const add = (verdict: ImportedServer['verdict'], reason: string): void => {
    result.servers.push({ name, url, description, verdict, reason });
  };

  let hasSecret = false;
  for (const [key, v] of Object.entries({ ...object(server.headers), ...object(server.env) })) {
    if (!SECRET_NAME.test(key) || typeof v !== 'string' || !v.trim()) continue;
    hasSecret = true;
    if (!PLACEHOLDER.test(v)) result.secretsDropped = true;
  }

  if (!url) {
    return add('unsupported', 'It runs as a program on one PC. Copilot needs a server with an https:// address.');
  }
  if (!HttpsUrl.safeParse(url).success) {
    return add('unsupported', "Its address isn't https://, or it holds a password. Copilot refuses both.");
  }
  if (type === 'sse' || /\/sse\/?$/.test(new URL(url).pathname)) {
    return add('attention', 'It uses the older SSE transport. Ask the supplier for its Streamable HTTP address.');
  }
  if (hasSecret) return add('attention', 'It uses a key. Your gateway can hold the key, so people never see it.');
  return add('ready', 'Remote server, ready to connect.');
}

function readServers(value: unknown, result: ImportResult): void {
  if (Array.isArray(value)) {
    value.forEach((v, i) => readServer(string(object(v).name) || `server-${i + 1}`, v, result));
    return;
  }
  for (const [name, server] of Object.entries(object(value))) readServer(name, server, result);
}

/** Splits one CSV line, honouring quoted values. */
function csvLine(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted && ch === '"' && line[i + 1] === '"') {
      cell += '"';
      i++;
    } else if (ch === '"') quoted = !quoted;
    else if (ch === ',' && !quoted) {
      cells.push(cell.trim());
      cell = '';
    } else cell += ch;
  }
  return [...cells, cell.trim()];
}

function readCsv(content: string, result: ImportResult): void {
  const rows = content.split(/\r?\n/).filter((l) => l.trim());
  const header = csvLine(rows[0] ?? '').map((h) => h.toLowerCase());
  const at = (names: string[]) => header.findIndex((h) => names.includes(h));
  const url = at(['url', 'address', 'endpoint', 'server']);
  const name = at(['name', 'title', 'connector', 'system']);
  const description = at(['description', 'summary', 'purpose']);
  if (url < 0) {
    result.problems.push('The first row needs a column called "url". "name" and "description" are optional.');
    return;
  }
  for (const row of rows.slice(1, 501)) {
    const cells = csvLine(row);
    const address = cells[url] ?? '';
    const title = (name >= 0 && cells[name]) || (URL.canParse(address) ? new URL(address).hostname : address);
    readServer(title, { url: address, description: description >= 0 ? cells[description] : '' }, result);
  }
  if (rows.length > 501) result.problems.push('Only the first 500 rows were read.');
}

/**
 * Reads whatever people already have: MCP settings from an editor, a plugin folder made for another AI tool, a
 * marketplace list, or a spreadsheet saved as CSV. Keys are recognized and dropped.
 */
export function readImport(files: Record<string, string>): ImportResult {
  const names = Object.keys(files);
  const result = empty(names.length === 1 ? (names[0] ?? '') : `${names.length} files`);

  for (const [path, content] of Object.entries(files)) {
    const file = path.replace(/\\/g, '/');
    const leaf = file.split('/').pop()?.toLowerCase() ?? '';
    if (leaf === 'skill.md') {
      const skill = readSkill(content, parse, file.split('/').at(-2) ?? '');
      if (skill) result.skills.push(skill);
      else result.problems.push(`${file} has no name, description or instructions.`);
      continue;
    }
    if (leaf.endsWith('.csv')) {
      readCsv(content, result);
      continue;
    }
    if (!leaf.endsWith('.json')) continue;
    let data: unknown;
    try {
      // Editor settings often hold comments and trailing commas, which YAML's flow syntax mostly tolerates.
      data = JSON.parse(content.replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1'));
    } catch {
      result.problems.push(`${file} isn't valid JSON.`);
      continue;
    }
    if (Array.isArray(data)) {
      readServers(data, result);
      continue;
    }
    const root = object(data);
    const servers = root.mcpServers ?? root.servers ?? object(root.mcp).servers;
    if (servers) readServers(servers, result);
    if (Array.isArray(root.plugins)) {
      for (const entry of root.plugins.slice(0, 500)) {
        const plugin = object(entry);
        const source = plugin.source;
        result.references.push({
          name: string(plugin.name),
          description: string(plugin.description).slice(0, 300),
          source: string(source) || string(object(source).url) || string(object(source).repo),
        });
      }
    }
  }
  if (!result.servers.length && !result.skills.length && !result.references.length && !result.problems.length) {
    result.problems.push('No servers or skills were found in this file.');
  }
  return result;
}
