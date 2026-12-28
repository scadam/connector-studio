import { parse } from 'yaml';
import type { SignIn, Tool } from './model.ts';
import { toTool } from './fingerprint.ts';
import { type RawTool } from './tools.ts';
import { count } from './words.ts';

type Json = Record<string, unknown>;

export interface OpenApiDiscovery {
  title: string;
  version: string;
  baseUrl: string;
  /** "3.0.1", "2.0" and so on. */
  format: string;
  tools: Tool[];
  signIn: Pick<SignIn, 'kind' | 'headerName' | 'authorizationEndpoint' | 'tokenEndpoint' | 'scopes'>;
  warnings: string[];
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head'] as const;
const MAX_SPEC = 2_000_000;

const object = (value: unknown): Json =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const string = (value: unknown): string => (typeof value === 'string' ? value : '');

export function parseSpec(source: string): Json {
  if (source.length > MAX_SPEC) throw new Error('This API description is larger than 2 MB. Upload a smaller one.');
  let document: unknown;
  try {
    document = parse(source, { maxAliasCount: 200 });
  } catch {
    throw new Error("This file isn't valid JSON or YAML.");
  }
  const spec = object(document);
  if (!string(spec.openapi) && string(spec.swagger) !== '2.0') {
    throw new Error("This file isn't an OpenAPI 3 or Swagger 2 description.");
  }
  return spec;
}

/** Names a tool the way the gateway does: the operation ID, or method and path when there is none. */
export function operationName(method: string, path: string, operation: Json): string {
  const id = string(operation.operationId).replace(/[^A-Za-z0-9_.-]+/g, '_');
  if (id) return id.slice(0, 64);
  const generated = `${method}_${path}`.replace(/[{}]/g, '').replace(/[^A-Za-z0-9]+/g, '_');
  return generated.replace(/^_+|_+$/g, '').slice(0, 64);
}

function resolve(spec: Json, node: unknown): Json {
  let current = object(node);
  for (let depth = 0; depth < 10 && typeof current.$ref === 'string'; depth++) {
    const pointer = current.$ref.replace(/^#\//, '').split('/');
    current = object(pointer.reduce<unknown>((at, key) => object(at)[unescape(key)], spec));
  }
  return current;
}

const unescape = (key: string) => decodeURIComponent(key).replace(/~1/g, '/').replace(/~0/g, '~');

function inputSchema(spec: Json, item: Json, operation: Json): Json {
  const properties: Json = {};
  const required: string[] = [];
  for (const entry of [...list(item.parameters), ...list(operation.parameters)]) {
    const parameter = resolve(spec, entry);
    const name = string(parameter.name);
    if (!name || parameter.in === 'header' || parameter.in === 'cookie') continue;
    const schema = object(parameter.schema);
    properties[name] = {
      ...(Object.keys(schema).length ? schema : { type: string(parameter.type) || 'string' }),
      ...(string(parameter.description) ? { description: string(parameter.description) } : {}),
    };
    if (parameter.required === true || parameter.in === 'path') required.push(name);
  }
  const body = resolve(spec, operation.requestBody);
  const schema = object(object(object(body.content)['application/json']).schema);
  if (Object.keys(schema).length) {
    properties.body = schema;
    if (body.required === true) required.push('body');
  }
  return { type: 'object', properties, ...(required.length ? { required: [...new Set(required)] } : {}) };
}

function readSignIn(spec: Json): OpenApiDiscovery['signIn'] {
  const none = { kind: 'none' as const, headerName: '', authorizationEndpoint: '', tokenEndpoint: '', scopes: [] };
  const schemes = object(object(spec.components).securitySchemes ?? spec.securityDefinitions);
  const definitions = Object.values(schemes).map((s) => resolve(spec, s));
  if (!definitions.length) return none;

  for (const scheme of definitions) {
    if (scheme.type !== 'oauth2') continue;
    const flows = object(scheme.flows);
    const flow = Object.keys(flows).length ? object(flows.authorizationCode ?? Object.values(flows)[0]) : scheme;
    const authorizationEndpoint = string(flow.authorizationUrl);
    return {
      kind: /microsoftonline\.com|sts\.windows\.net/.test(authorizationEndpoint) ? 'entra' : 'oauth',
      headerName: '',
      authorizationEndpoint,
      tokenEndpoint: string(flow.tokenUrl),
      scopes: Object.keys(object(flow.scopes)),
    };
  }
  const key = definitions.find((s) => s.type === 'apiKey' && s.in === 'header');
  if (key) return { ...none, kind: 'api-key', headerName: string(key.name) };
  const http = definitions.find((s) => s.type === 'http' || s.type === 'basic');
  if (http) return { ...none, kind: 'api-key', headerName: 'Authorization' };
  return { ...none, kind: 'unknown' };
}

function baseUrl(spec: Json, specUrl: string): string {
  const server = string(object(list(spec.servers)[0]).url);
  if (server && !server.includes('{')) {
    if (URL.canParse(server)) return server.replace(/^http:/, 'https:');
    if (specUrl && URL.canParse(server, specUrl)) return new URL(server, specUrl).toString();
  }
  const host = string(spec.host);
  if (host) return `https://${host}${string(spec.basePath)}`;
  return '';
}

export function discoverOpenApi(source: string, specUrl = ''): OpenApiDiscovery {
  const spec = parseSpec(source);
  const warnings: string[] = [];
  const tools: Tool[] = [];
  const names = new Set<string>();
  let unnamed = 0;
  let undescribed = 0;

  for (const [path, value] of Object.entries(object(spec.paths))) {
    const item = resolve(spec, value);
    for (const method of METHODS) {
      if (!item[method]) continue;
      const operation = object(item[method]);
      if (!operation.operationId) unnamed++;
      let name = operationName(method, path, operation);
      for (let n = 2; names.has(name); n++) name = `${operationName(method, path, operation).slice(0, 60)}_${n}`;
      names.add(name);
      const description = [string(operation.summary), string(operation.description)].filter(Boolean).join('. ');
      if (!description) undescribed++;
      const raw: RawTool = {
        name,
        title: string(operation.summary),
        description: description || `${method.toUpperCase()} ${path}`,
        inputSchema: inputSchema(spec, item, operation),
        annotations: annotationsFor(method, name),
      };
      tools.push(toTool(raw, { method: method.toUpperCase(), path }));
    }
  }

  const info = object(spec.info);
  const base = baseUrl(spec, specUrl);
  if (!base) warnings.push("The file doesn't say where the API runs. Enter its https:// address.");
  if (unnamed) {
    const some = count(unnamed, 'operation has', 'operations have');
    warnings.push(`${some} no operation ID, so the Studio makes up a tool name.`);
  }
  if (undescribed) {
    const some = count(undescribed, 'operation has', 'operations have');
    warnings.push(`${some} no description. Copilot chooses tools by description.`);
  }
  if (tools.length > 25) {
    warnings.push(
      `This API has ${tools.length} operations. Choose the few a person needs; long lists make Copilot less accurate.`,
    );
  }
  if (!tools.length) warnings.push('This file describes no operations.');

  return {
    title: string(info.title),
    version: string(info.version),
    baseUrl: base,
    format: string(spec.openapi) || string(spec.swagger),
    tools,
    signIn: readSignIn(spec),
    warnings,
  };
}

function annotationsFor(method: string, name: string): RawTool['annotations'] {
  if (method === 'get' || method === 'head') return { readOnlyHint: true };
  if (method === 'delete') return { destructiveHint: true };
  // A POST can be a search, so its name decides, and a person confirms it.
  return method === 'post' && /search|query|lookup|find/i.test(name) ? {} : { readOnlyHint: false };
}

/**
 * Keeps only the approved operations and the definitions they use, so nothing else about the API is handed to the
 * gateway. Operation IDs are written out where the original had none, so tool names stay stable.
 */
export function subsetSpec(source: string, toolNames: string[], serverUrl = ''): Json {
  const spec = parseSpec(source);
  const keep = new Set(toolNames);
  const names = new Set<string>();
  const paths: Json = {};
  for (const [path, value] of Object.entries(object(spec.paths))) {
    const item = resolve(spec, value);
    const kept: Json = {};
    for (const method of METHODS) {
      if (!item[method]) continue;
      const operation = object(item[method]);
      const wanted = operationName(method, path, operation);
      let name = wanted;
      for (let n = 2; names.has(name); n++) name = `${wanted.slice(0, 60)}_${n}`;
      names.add(name);
      if (keep.has(name)) kept[method] = { ...operation, operationId: name };
    }
    if (!Object.keys(kept).length) continue;
    paths[path] = { ...(item.parameters ? { parameters: item.parameters } : {}), ...kept };
  }

  const result: Json = { ...spec, paths };
  delete result.webhooks;
  delete result.tags;
  if (serverUrl && string(spec.openapi)) result.servers = [{ url: serverUrl }];

  const used = new Set<string>();
  const visit = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      if (key === '$ref' && typeof value === 'string' && value.startsWith('#/') && !used.has(value)) {
        used.add(value);
        visit(
          value
            .slice(2)
            .split('/')
            .reduce<unknown>((at, k) => object(at)[unescape(k)], spec),
        );
      } else {
        visit(value);
      }
    }
  };
  visit(paths);

  const prune = (section: Json, prefix: string): Json =>
    Object.fromEntries(Object.entries(section).filter(([name]) => used.has(`${prefix}/${escape(name)}`)));
  if (spec.components) {
    const components = object(spec.components);
    const kept: Json = components.securitySchemes ? { securitySchemes: components.securitySchemes } : {};
    for (const [section, value] of Object.entries(components)) {
      if (section === 'securitySchemes') continue;
      const entries = prune(object(value), `#/components/${section}`);
      if (Object.keys(entries).length) kept[section] = entries;
    }
    result.components = kept;
  }
  for (const section of ['definitions', 'parameters', 'responses']) {
    if (spec[section]) result[section] = prune(object(spec[section]), `#/${section}`);
  }
  return result;
}

const escape = (name: string) => name.replace(/~/g, '~0').replace(/\//g, '~1');
