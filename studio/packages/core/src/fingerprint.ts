import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type { Tool } from './model.ts';
import { canonicalJson, classify, type RawTool } from './tools.ts';

/*
 * Fingerprints, and tools that have one. They need a package. That is why they aren't in tools.ts, which setup uses
 * before anything is installed.
 */

export function hash(value: unknown): string {
  return bytesToHex(sha256(utf8ToBytes(canonicalJson(value))));
}

/**
 * The gateway prefixes names with a namespace and passes on only the name, the description and the inputs, so the
 * fingerprint covers what reaches the model on every path.
 */
export function fingerprint(tool: Pick<RawTool, 'name' | 'description' | 'inputSchema'>): string {
  return hash({ name: tool.name, description: tool.description ?? '', inputSchema: tool.inputSchema ?? {} });
}

/** MCP Apps marks a tool that opens a view with the view's address, and a tool that only a view may call. */
function viewOf({ _meta = {} }: RawTool): Tool['view'] {
  const ui = (_meta.ui ?? {}) as { resourceUri?: unknown; visibility?: unknown };
  if (ui.resourceUri || _meta['ui/resourceUri'] || _meta['openai/outputTemplate']) return 'opens';
  const hidden = Array.isArray(ui.visibility) && !ui.visibility.includes('model');
  return hidden || _meta['openai/visibility'] === 'private' ? 'inside' : 'none';
}

/** Only read-only tools start switched on. Anything that changes data is a deliberate choice. */
export function toTool(raw: RawTool, operation: Tool['operation'] = null): Tool {
  const { access, accessFrom } = classify(raw);
  return {
    name: raw.name,
    title: (raw.title ?? raw.annotations?.title ?? '').slice(0, 200),
    description: (raw.description ?? '').slice(0, 8000),
    access,
    accessFrom,
    stated: accessFrom === 'server' ? access : '',
    enabled: access === 'read',
    held: false,
    mark: '',
    fingerprint: fingerprint(raw),
    inputSchema: raw.inputSchema ?? {},
    view: viewOf(raw),
    operation,
  };
}
