import { parse } from 'yaml';
import type { SecretHeader, SignIn, Tool } from './model.ts';
import { toTool } from './fingerprint.ts';
import type { RawTool } from './tools.ts';
import { count, shorten } from './words.ts';

/*
 * Reads the description of a REST API, and brings each operation into a form from which a gateway makes a tool that
 * works. Microsoft doesn't document what an Azure AI Gateway does with a description. It was measured on December 28,
 * 2026:
 * - It ignores the inputs that all operations of a path share, and whatever the body of a request refers to.
 * - It drops the list of allowed values, so they have to be in the text that Copilot reads.
 * - It writes lists and yes-or-no values into an address in a way that few systems understand.
 * - It puts the fields of a body next to the other inputs and refuses every field that isn't described. A body without a
 *   type is passed on as it is.
 * - It can't send forms or files.
 */

type Json = Record<string, unknown>;

export interface OpenApiDiscovery {
  title: string;
  version: string;
  /** Where the API runs. Parts that differ for each customer are in curly brackets. */
  baseUrl: string;
  /** "3.0.1", "2.0" and so on. */
  format: string;
  tools: Tool[];
  signIn: Pick<
    SignIn,
    'kind' | 'keys' | 'headers' | 'authorizationEndpoint' | 'tokenEndpoint' | 'scopes' | 'tokenParameters'
  >;
  warnings: string[];
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head'] as const;
const MAX_SPEC = 2_000_000;
/** The most that one tool may say about its inputs, in characters. */
const MAX_INPUTS = 6000;

const object = (value: unknown): Json =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const string = (value: unknown): string => (typeof value === 'string' ? value : '');
const isEmpty = (value: Json) => !Object.keys(value).length;
/** Text without the markup that suppliers use on their web pages. */
const words = (value: unknown) =>
  string(value)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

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

const unescape = (key: string) => decodeURIComponent(key).replace(/~1/g, '/').replace(/~0/g, '~');

function resolve(spec: Json, node: unknown): Json {
  let current = object(node);
  for (let depth = 0; depth < 10 && typeof current.$ref === 'string'; depth++) {
    const pointer = current.$ref.replace(/^#\//, '').split('/');
    current = object(pointer.reduce<unknown>((at, key) => object(at)[unescape(key)], spec));
  }
  return current;
}

// ---- What an operation asks for -------------------------------------------------------------------------------------

const kindOf = (schema: Json): string =>
  string(list(schema.type).find((t) => t !== 'null') ?? schema.type) ||
  (isEmpty(object(schema.properties)) ? '' : 'object');

/** A schema together with everything that it takes over from others. Of several forms, the first one is enough. */
function whole(spec: Json, node: unknown, left = 8): Json {
  const own = resolve(spec, node);
  if (!left) return own;
  const form = [...list(own.oneOf), ...list(own.anyOf)].find((s) => kindOf(resolve(spec, s)) !== 'null');
  const parts = [...list(own.allOf), ...(form ? [form] : [])].map((s) => whole(spec, s, left - 1));
  return [...parts, own].reduce<Json>(
    (all, part) => ({
      ...all,
      ...part,
      properties: { ...object(all.properties), ...object(part.properties) },
      required: [...list(all.required), ...list(part.required)],
    }),
    {},
  );
}

/** Says which values are allowed, unless the text does so already. */
function withValues(text: string, values: unknown[]): string {
  const known = values.filter((v) => v !== null && v !== '').map(String);
  if (!known.length || known.length > 30 || known.every((v) => text.includes(v))) return text;
  const rest = known.length === 1 ? `Always ${known[0]}.` : `One of: ${known.join(', ')}.`;
  return text ? `${text.replace(/[.\s]*$/, '.')} ${rest}` : rest;
}

const PLAIN = ['enum', 'default', 'format', 'minimum', 'maximum', 'minLength', 'maxLength', 'pattern'];
const plain = (schema: Json): Json =>
  Object.fromEntries(PLAIN.filter((key) => schema[key] !== undefined).map((key) => [key, schema[key]]));

/** A schema that needs nothing else to be understood. Nothing at all when it leaves open which fields there are. */
function closed(spec: Json, node: unknown, depth: number, above: string[] = []): Json | undefined {
  const ref = string(object(node).$ref);
  if (ref && above.includes(ref)) return undefined;
  const within = ref ? [...above, ref] : above;
  const schema = whole(spec, node);
  const type = kindOf(schema);
  const text = withValues(shorten(words(schema.description), 400), list(schema.enum));
  const about = text ? { description: text } : {};
  if (type === 'object') {
    const needed = new Set(list(schema.required).map(String));
    const properties: Json = {};
    for (const [name, value] of depth ? Object.entries(object(schema.properties)) : []) {
      if (whole(spec, value, 1).readOnly === true) {
        needed.delete(name);
        continue;
      }
      const field = closed(spec, value, depth - 1, within);
      if (field) properties[name] = field;
      else if (needed.has(name)) return undefined;
    }
    if (isEmpty(properties)) return undefined;
    const required = [...needed].filter((name) => name in properties);
    return { type, ...about, properties, ...(required.length ? { required } : {}) };
  }
  if (type === 'array') {
    const items = depth ? closed(spec, schema.items, depth - 1, within) : undefined;
    return items && { type, ...about, items };
  }
  return type || list(schema.enum).length ? { ...plain(schema), type: type || 'string', ...about } : undefined;
}

interface Input {
  name: string;
  in: string;
  required: boolean;
  description: string;
  schema: Json;
}

/** In an address or a header, everything is text. This says how to write what isn't. */
const AS_TEXT: Record<string, string> = {
  array: 'Separate several with commas.',
  boolean: 'Write true or false.',
  object: 'As JSON text.',
};

function inputOf(spec: Json, parameter: Json): Input {
  const content = object(Object.values(object(parameter.content))[0]);
  // Swagger 2 keeps the type on the input itself.
  const schema = whole(spec, parameter.schema ?? content.schema ?? { ...parameter, required: undefined });
  const kind = kindOf(schema);
  const values = kind === 'array' ? list(whole(spec, schema.items).enum) : list(schema.enum);
  const text = withValues(shorten(words(parameter.description) || words(schema.description), 400), values);
  const how = AS_TEXT[kind];
  return {
    name: string(parameter.name),
    in: string(parameter.in),
    required: parameter.required === true || parameter.in === 'path',
    description: how ? `${text.replace(/[.\s]*$/, text ? '. ' : '')}${how}` : text,
    schema: how ? { type: 'string' } : { ...plain(schema), type: kind || 'string' },
  };
}

interface Body {
  /** Its media type, such as "application/json". */
  type: string;
  required: boolean;
  /** Has no type when the gateway has to pass on whatever it is given. */
  schema: Json;
}

/** What an operation sends besides its address. A form or a file is something that an Azure gateway can't send. */
function bodyOf(spec: Json, operation: Json, parameters: Json[], others: Set<string>): Body | 'form' | null {
  if (parameters.some((p) => p.in === 'formData')) return 'form';
  const inside = parameters.find((p) => p.in === 'body');
  const body = inside
    ? { required: inside.required, description: inside.description, content: { 'application/json': inside } }
    : resolve(spec, operation.requestBody);
  const content = object(body.content);
  const types = Object.keys(content);
  if (!types.length) return null;
  const found = types.find((t) => /[/+]json\b/i.test(t)) ?? types.find((t) => /^(\*\/\*$|text\/)|\bxml\b/i.test(t));
  if (!found) return 'form';
  const type = found === '*/*' ? 'application/json' : found;
  const required = body.required === true;
  const text = shorten(words(body.description), 400);
  if (!/json/i.test(type))
    return { type, required, schema: { type: 'string', ...(text ? { description: text } : {}) } };

  // The records of some systems are so deep that Copilot would drown in them. Then their outer fields have to do.
  const { schema: raw } = object(content[found]);
  for (const depth of [5, 3, 2]) {
    const schema = closed(spec, raw, depth);
    if (!schema || JSON.stringify(schema).length > MAX_INPUTS) continue;
    if (schema.type !== 'object') return { type, required, schema };
    const fields = Object.entries(object(schema.properties)).filter(([name]) => !others.has(name));
    if (!fields.length) return null;
    const needed = list(schema.required).filter((name) => !others.has(String(name)));
    return {
      type,
      required,
      schema: {
        type: 'object',
        properties: Object.fromEntries(fields),
        ...(needed.length ? { required: needed } : {}),
      },
    };
  }
  const known = Object.keys(object(whole(spec, raw).properties)).slice(0, 40);
  const about = text || words(object(raw).description);
  const names = known.length ? `Its fields: ${known.join(', ')}.` : '';
  return { type, required, schema: { description: [about || 'JSON text.', names].filter(Boolean).join(' ') } };
}

interface Operation {
  name: string;
  title: string;
  description: string;
  method: (typeof METHODS)[number];
  path: string;
  reads: boolean;
  inputs: Input[];
  body: Body | null;
}

/** Every operation, in the form that is handed to a gateway and shown to people. */
function operationsOf(spec: Json) {
  const operations: Operation[] = [];
  const names = new Set<string>();
  const without = { form: 0, id: 0, words: 0 };
  for (const [path, value] of Object.entries(object(spec.paths))) {
    const item = resolve(spec, value);
    for (const method of METHODS) {
      if (!item[method]) continue;
      const operation = object(item[method]);
      const wanted = operationName(method, path, operation);
      let name = wanted;
      for (let n = 2; names.has(name); n++) name = `${wanted.slice(0, 60)}_${n}`;
      names.add(name);

      // An operation may say something else about an input than its path does. Then the operation counts.
      const parameters = new Map<string, Json>();
      for (const entry of [...list(item.parameters), ...list(operation.parameters)]) {
        const parameter = resolve(spec, entry);
        parameters.set(`${string(parameter.in)} ${string(parameter.name)}`, parameter);
      }
      const inputs = [...parameters.values()]
        .filter((p) => p.in === 'path' || p.in === 'query' || (p.in === 'header' && p.required === true))
        .filter((p) => p.name && !(p.in === 'header' && /^(accept|authorization|content-type)$/i.test(string(p.name))))
        .map((p) => inputOf(spec, p));
      const body = bodyOf(spec, operation, [...parameters.values()], new Set(inputs.map((i) => i.name)));
      if (body === 'form') {
        without.form++;
        continue;
      }
      if (!operation.operationId) without.id++;
      const title = words(operation.summary);
      const start = title.replace(/\.$/, '');
      const details = words(operation.description);
      const both = start && details.startsWith(start) ? details : [start, details].filter(Boolean).join('. ');
      if (!both) without.words++;
      operations.push({
        name,
        title,
        description: shorten(both, 1000) || `${method.toUpperCase()} ${path}`,
        method,
        path,
        reads: method === 'get' || method === 'head' || operation['x-reads'] === true,
        inputs,
        body,
      });
    }
  }
  return { operations, without };
}

/** What a tool asks for. The gateway puts the fields of a body next to the other inputs. */
function inputSchema({ inputs, body }: Operation): Json {
  const properties: Json = {};
  const required: unknown[] = [];
  for (const { name, schema, description, required: needed } of inputs) {
    properties[name] = { ...schema, ...(description ? { description } : {}) };
    if (needed) required.push(name);
  }
  if (body?.schema.type === 'object') {
    Object.assign(properties, body.schema.properties);
    required.push(...list(body.schema.required));
  } else if (body) {
    properties.body = { type: 'string', ...body.schema };
    if (body.required) required.push('body');
  }
  return { type: 'object', properties, ...(required.length ? { required: [...new Set(required)] } : {}) };
}

function annotationsFor({ method, name, reads }: Operation): RawTool['annotations'] {
  if (reads) return { readOnlyHint: true };
  if (method === 'delete') return { destructiveHint: true };
  // A POST can be a search, so its name decides, and a person confirms it.
  return method === 'post' && /search|query|lookup|find/i.test(name) ? {} : { readOnlyHint: false };
}

// ---- How it signs in ------------------------------------------------------------------------------------------------

const NO_SIGN_IN: OpenApiDiscovery['signIn'] = {
  kind: 'none',
  keys: [],
  headers: [],
  authorizationEndpoint: '',
  tokenEndpoint: '',
  scopes: [],
  tokenParameters: [],
};

const settings = (value: unknown) =>
  Object.entries(object(value)).map(([name, v]) => ({ name, value: typeof v === 'string' ? v : JSON.stringify(v) }));

/** A key in a header. The Studio's own descriptions also say what people enter, and what goes around it. */
function keyIn(scheme: Json): SecretHeader | null {
  const asks = list(scheme['x-asks']).map(String);
  const key = (name: string, format: string, usual: string[]): SecretHeader => ({
    name,
    format: string(scheme['x-format']) || format,
    asks: asks.length ? asks : usual,
  });
  if (scheme.type === 'apiKey') return scheme.in === 'header' ? key(string(scheme.name), '{}', ['API key']) : null;
  if (scheme.type !== 'http' && scheme.type !== 'basic') return null;
  return /^basic$/i.test(string(scheme.scheme) || scheme.type)
    ? key('Authorization', 'Basic {}:{}', ['User name', 'Password'])
    : key('Authorization', 'Bearer {}', ['API key']);
}

/** One way to sign in, for which all of these are needed together. */
function wayWith(schemes: Json[]): Partial<OpenApiDiscovery['signIn']> | null {
  const [only] = schemes;
  if (only?.type === 'oauth2' && schemes.length === 1) {
    const flows = object(only.flows);
    // A gateway signs in as itself, so the way that needs no person comes first.
    const flow = object(flows.clientCredentials ?? flows.authorizationCode ?? Object.values(flows)[0] ?? only);
    const authorizationEndpoint = string(flow.authorizationUrl);
    const tokenEndpoint = string(flow.tokenUrl);
    const entra = /microsoftonline\.com|sts\.windows\.net/.test(authorizationEndpoint + tokenEndpoint);
    return {
      kind: entra ? 'entra' : 'oauth',
      authorizationEndpoint,
      tokenEndpoint,
      scopes: Object.keys(object(flow.scopes)),
      tokenParameters: settings(only['x-token-parameters']),
    };
  }
  const keys = schemes.map(keyIn).filter((k) => k !== null);
  return keys.length === schemes.length ? { kind: 'api-key', keys } : null;
}

function readSignIn(spec: Json): OpenApiDiscovery['signIn'] {
  const schemes = object(object(spec.components).securitySchemes ?? spec.securityDefinitions);
  const asked = list(spec.security)
    .map((s) => Object.keys(object(s)))
    .filter((names) => names.length);
  const ways = (asked.length ? asked : Object.keys(schemes).map((name) => [name])).map((names) =>
    wayWith(names.map((name) => resolve(spec, schemes[name]))),
  );
  // With Microsoft Entra, the system still sees the person. After that, a key is the least work.
  const [best] = ['entra', 'api-key', 'oauth'].flatMap((kind) => ways.find((w) => w?.kind === kind) ?? []);
  return {
    ...NO_SIGN_IN,
    headers: settings(spec['x-headers']),
    ...(best ?? (ways.length ? { kind: 'unknown' as const } : {})),
  };
}

// ---- The whole description ------------------------------------------------------------------------------------------

function baseUrl(spec: Json, specUrl = ''): string {
  const server = string(object(list(spec.servers)[0]).url);
  if (/^(https?:\/\/|\{)/i.test(server)) return server.replace(/^(http:\/\/|(?=\{))/i, 'https://');
  if (server && specUrl && URL.canParse(server, specUrl)) return new URL(server, specUrl).toString();
  const host = string(spec.host);
  return host ? `https://${host}${string(spec.basePath)}` : '';
}

export function discoverOpenApi(source: string, specUrl = ''): OpenApiDiscovery {
  const spec = parseSpec(source);
  const { operations, without } = operationsOf(spec);
  const tools = operations.map((o) =>
    toTool(
      {
        name: o.name,
        title: o.title,
        description: o.description,
        inputSchema: inputSchema(o),
        annotations: annotationsFor(o),
      },
      { method: o.method.toUpperCase(), path: o.path },
    ),
  );
  const info = object(spec.info);
  const base = baseUrl(spec, specUrl);
  const have = (n: number) => count(n, 'operation has', 'operations have');
  const warnings = [
    !base && "The file doesn't say where the API runs. Enter its https:// address.",
    !tools.length && 'This file describes no operations that your gateway could use.',
    tools.length > 25 &&
      `This API has ${tools.length} operations. Choose the few a person needs; long lists make Copilot less accurate.`,
    without.form > 0 &&
      `Left out, because your gateway can't send forms or files: ${count(without.form, 'operation')}.`,
    without.id > 0 && `${have(without.id)} no operation ID, so the Studio makes up a tool name.`,
    without.words > 0 && `${have(without.words)} no description. Copilot chooses tools by description.`,
  ];
  return {
    title: words(info.title),
    version: string(info.version),
    baseUrl: base,
    format: string(spec.openapi) || string(spec.swagger),
    tools,
    signIn: readSignIn(spec),
    warnings: warnings.filter((w) => w !== false),
  };
}

/**
 * A description of only the approved operations, so nothing else about the API is handed to the gateway. It refers to
 * nothing outside itself, so the gateway offers exactly what people approved.
 */
export function subsetSpec(source: string, toolNames: string[], serverUrl = ''): Json {
  const spec = parseSpec(source);
  const keep = new Set(toolNames);
  const paths: Record<string, Json> = {};
  for (const { name, description, method, path, inputs, body } of operationsOf(spec).operations) {
    if (!keep.has(name)) continue;
    (paths[path] ??= {})[method] = {
      operationId: name,
      description,
      parameters: inputs,
      ...(body ? { requestBody: { required: body.required, content: { [body.type]: { schema: body.schema } } } } : {}),
      responses: { default: { description: 'What the system answers.' } },
    };
  }
  const { title, version } = object(spec.info);
  return {
    openapi: '3.0.3',
    info: { title: words(title) || 'API', version: string(version) || '1' },
    servers: [{ url: serverUrl || baseUrl(spec) }],
    paths,
  };
}

/**
 * The approved operations once more, in the older form that Power Platform wants for a connector of one's own. It knows
 * one key at most, and people enter that when they connect.
 */
export function swaggerOf(source: string, toolNames: string[], serverUrl = '', keyHeader = ''): Json {
  const spec = subsetSpec(source, toolNames, serverUrl);
  const server = string(object(list(spec.servers)[0]).url);
  if (!URL.canParse(server)) throw new Error('Nobody knows where this API runs. Enter its https:// address.');
  const { host, pathname } = new URL(server);
  const paths = Object.entries(object(spec.paths)).map(([path, operations]) => {
    const methods = Object.entries(object(operations)).map(([method, value]) => {
      const { requestBody, parameters, responses: _all, ...operation } = object(value);
      const [[type, body] = []] = Object.entries(object(object(requestBody).content));
      return [
        method,
        {
          ...operation,
          summary: shorten(string(operation.description), 80),
          ...(type ? { consumes: [type] } : {}),
          parameters: [
            ...list(parameters).map((entry) => {
              const { schema, ...input } = object(entry);
              return { ...input, ...object(schema), description: string(input.description) };
            }),
            ...(body
              ? [{ name: 'body', in: 'body', required: object(requestBody).required, schema: object(body).schema }]
              : []),
          ],
          responses: { default: { description: 'What the system answers.', schema: {} } },
        },
      ];
    });
    return [path, Object.fromEntries(methods) as Json];
  });
  return {
    swagger: '2.0',
    info: { ...object(spec.info), description: 'Made with Copilot Connector Studio.' },
    host,
    basePath: pathname.replace(/\/+$/, '') || '/',
    schemes: ['https'],
    consumes: ['application/json'],
    produces: ['application/json'],
    paths: Object.fromEntries(paths),
    ...(keyHeader
      ? {
          securityDefinitions: { api_key: { type: 'apiKey', in: 'header', name: keyHeader } },
          security: [{ api_key: [] }],
        }
      : { securityDefinitions: {}, security: [] }),
  };
}
