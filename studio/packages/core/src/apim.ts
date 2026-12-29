import { azureGateway, type Connection, isSimple, type SignIn } from './model.ts';
import { headersFor, NotReadyError, permissionsOf } from './gateway.ts';
import { CONNECTION_HEADER, INNER_TRACE_HEADER, PROGRAM_HEADER } from './route.ts';
import { callable } from './tools.ts';

export interface ApimResource {
  /** Path below the API Management service, for example /apis/prices. */
  path: string;
  title: string;
  body: Record<string, unknown>;
}

export interface ApimOptions {
  serviceId: string;
  tenantId: string;
  /** Client ID of the app that stands for the gateway. It swaps a person's sign-in for one that a system accepts. */
  audience: string;
  scope: string;
  /** The managed identity that vouches for this app, so that nobody has to store a secret. */
  identityClientId: string;
  /** IDs of the people and groups that may use it. */
  holders: string[];
  spec?: string;
}

/** Why the Studio can't publish a system on an API Management instance. Empty when it can. */
export function unfitFor(
  gateway: { kind: string; tier?: string },
  { system, signIn }: { system: Pick<Connection['system'], 'kind' | 'reachable'>; signIn: Pick<SignIn, 'kind'> },
): string {
  if (gateway.kind !== 'api-management') return '';
  if (signIn.kind !== 'none' && signIn.kind !== 'entra' && signIn.kind !== 'unknown') {
    return 'On API Management, the Studio publishes only systems with a work account or without a sign-in.';
  }
  if (!isSimple(gateway)) return '';
  if (system.kind === 'openapi') return "The Consumption tier of API Management can't turn a REST API into tools.";
  return system.reachable === 'private' ? "The Consumption tier of API Management can't reach a private network." : '';
}

/** API Management refuses a second API with the same display name, so the server's own name goes behind it. */
export const markOf = (server: string) => ` · ${server}`;

/** Who made an API, for the list of what is on a gateway. */
export const APIM_MAKER = 'Copilot Connector Studio';

const xml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A list for a program that runs on the gateway. The model allows nothing in these that could end the quotation. */
const list = (values: string[]) => `new string[] { ${values.map((v) => `"${v}"`).join(', ')} }`;

const setHeader = ({ name, value }: { name: string; value: string }) =>
  `<set-header name="${xml(name)}" exists-action="override"><value>${xml(value)}</value></set-header>`;

/** API Management doesn't hand tokens to Microsoft Entra by itself, so its policy checks the caller's token. */
const checkToken = (
  o: ApimOptions,
) => `<validate-azure-ad-token tenant-id="${xml(o.tenantId)}" output-token-variable-name="jwt">
      <audiences>
        <audience>${xml(o.audience)}</audience>
        <audience>api://${xml(o.audience)}</audience>
      </audiences>
      <required-claims>
        <claim name="scp" match="any" separator=" "><value>${xml(o.scope)}</value></claim>
      </required-claims>
    </validate-azure-ad-token>`;

/** There are no roles on a single API, so the policy compares the person, and the groups that the token names. */
const onlyHolders = (ids: string[]) => `<choose>
      <when condition="@(!((Jwt)context.Variables["jwt"]).Claims.Where(c => c.Key == "oid" || c.Key == "groups").SelectMany(c => c.Value).Intersect(${list(ids)}).Any())">
        <return-response><set-status code="403" reason="Forbidden" /></return-response>
      </when>
    </choose>`;

/** Whoever has the same key shares a count, in every API of the instance. So the connection is part of the key. */
const limitCalls = (server: string, perMinute: number) =>
  `<rate-limit-by-key calls="${perMinute}" renewal-period="60" counter-key="@("${server}/" + ((Jwt)context.Variables["jwt"]).Claims.GetValueOrDefault("oid", ""))" />`;

/** The token was meant for the gateway. The system behind it never sees it. */
const dropToken = '<set-header name="Authorization" exists-action="delete" />';

/**
 * Swaps the token for one that the system accepts and that names the same person. The gateway's managed identity vouches
 * for the app that asks for it.
 */
const passPerson = (
  o: ApimOptions,
  scopes: string[],
) => `<authentication-managed-identity resource="api://AzureADTokenExchange" client-id="${xml(o.identityClientId)}" output-token-variable-name="voucher" />
    <send-request mode="new" response-variable-name="swap" timeout="20">
      <set-url>https://login.microsoftonline.com/${xml(o.tenantId)}/oauth2/v2.0/token</set-url>
      <set-method>POST</set-method>
      <set-header name="Content-Type" exists-action="override"><value>application/x-www-form-urlencoded</value></set-header>
      <set-body>@("${form({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        requested_token_use: 'on_behalf_of',
        client_id: o.audience,
        client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
        scope: scopes.join(' '),
      })}&client_assertion=" + (string)context.Variables["voucher"] + "&assertion=" + context.Request.Headers.GetValueOrDefault("Authorization", "").Split(' ').Last())</set-body>
    </send-request>
    <set-variable name="swapped" value="@(((IResponse)context.Variables["swap"]).Body.As<JObject>())" />
    <choose>
      <when condition="@(((JObject)context.Variables["swapped"])["access_token"] == null)">
        <return-response>
          <set-status code="502" reason="Sign-in failed" />
          <set-header name="Content-Type" exists-action="override"><value>application/json</value></set-header>
          <set-body>@{
            var why = (string)((JObject)context.Variables["swapped"])["error_description"] ?? "";
            var end = why.IndexOf("Trace ID");
            var error = new JObject(new JProperty("code", -32001), new JProperty("message", "Your gateway couldn't sign in to this system as the person. " + (end < 0 ? why : why.Substring(0, end)).Trim()));
            return new JObject(new JProperty("jsonrpc", "2.0"), new JProperty("id", null), new JProperty("error", error)).ToString();
          }</set-body>
        </return-response>
      </when>
    </choose>
    <set-header name="Authorization" exists-action="override"><value>@("Bearer " + (string)((JObject)context.Variables["swapped"])["access_token"])</value></set-header>`;

const form = (fields: Record<string, string>) => new URLSearchParams(fields).toString();

/** Tells a system of the customer's own which address was called, and by which program. */
const introduce = (address: string) => [
  setHeader({ name: CONNECTION_HEADER, value: address }),
  `<set-header name="${PROGRAM_HEADER}" exists-action="override"><value>@(((Jwt)context.Variables["jwt"]).Claims.GetValueOrDefault("azp", ""))</value></set-header>`,
];

/** Lets the Studio see the second hop too. It needs a token from Azure that only people who run this service can get. */
const traceBoth = `<choose>
      <when condition="@(context.Request.Headers.ContainsKey("${INNER_TRACE_HEADER}"))">
        <set-header name="Apim-Debug-Authorization" exists-action="override">
          <value>@(context.Request.Headers.GetValueOrDefault("${INNER_TRACE_HEADER}", ""))</value>
        </set-header>
        <set-header name="${INNER_TRACE_HEADER}" exists-action="delete" />
      </when>
    </choose>`;

/**
 * API Management passes on every tool of an existing MCP server. This refuses the ones that nobody approved. The names
 * become part of a program that runs on the gateway. The model allows only letters, digits and _ . / - in them.
 */
const onlyTools = (
  names: string[],
) => `<set-variable name="rpc" value="@(context.Request.Body == null ? null : context.Request.Body.As<JObject>(preserveContent: true))" />
    <choose>
      <when condition="@{
        var rpc = (JObject)context.Variables["rpc"];
        var approved = ${list(names)};
        return rpc != null && (string)rpc["method"] == "tools/call" && !approved.Contains((string)rpc["params"]["name"]);
      }">
        <return-response>
          <set-status code="200" reason="OK" />
          <set-header name="Content-Type" exists-action="override"><value>application/json</value></set-header>
          <set-body>@{
            var rpc = (JObject)context.Variables["rpc"];
            var error = new JObject(new JProperty("code", -32602), new JProperty("message", "Unknown tool: " + rpc["params"]["name"]));
            return new JObject(new JProperty("jsonrpc", "2.0"), new JProperty("id", rpc["id"]), new JProperty("error", error)).ToString();
          }</set-body>
        </return-response>
      </when>
    </choose>`;

/** Takes the same ones off the list. A server sends it as one JSON text, or as an event with that text on one line. */
const onlyTheirList = (names: string[]) => `<choose>
      <when condition="@{
        object rpc;
        return context.Variables.TryGetValue("rpc", out rpc) && rpc != null && (string)((JObject)rpc)["method"] == "tools/list" && context.Response.StatusCode == 200;
      }">
        <set-body>@{
          var approved = ${list(names)};
          var answer = context.Response.Body.As<string>(preserveContent: true);
          var whole = answer.TrimStart().StartsWith("{");
          var parts = whole ? new string[] { answer } : answer.Split('\\n');
          return string.Join("\\n", parts.Select(part => {
            var at = part.IndexOf('{');
            if (at < 0 || !(whole || part.StartsWith("data:"))) { return part; }
            var reply = JObject.Parse(part.Substring(at));
            var tools = reply.SelectToken("result.tools") as JArray;
            if (tools == null) { return part; }
            reply["result"]["tools"] = new JArray(tools.Where(t => approved.Contains((string)t["name"])));
            return part.Substring(0, at) + reply.ToString(Newtonsoft.Json.Formatting.None);
          }));
        }</set-body>
      </when>
    </choose>`;

const policy = (api: string, title: string, inbound: string[], outbound = ''): ApimResource => ({
  path: `/apis/${api}/policies/policy`,
  title,
  body: {
    properties: {
      format: 'rawxml',
      value: `<policies>
  <inbound>
    <base />
    ${inbound.filter(Boolean).join('\n    ')}
  </inbound>
  <backend><base /></backend>
  <outbound>
    <base />${outbound ? `\n    ${outbound}` : ''}
  </outbound>
  <on-error><base /></on-error>
</policies>`,
    },
  },
});

/**
 * The resources that turn a connection into an MCP server on API Management, in the order they must be created: for a
 * REST API, the API itself and then an MCP server over its operations; for an MCP server, a way through to it.
 */
export function compileApim(c: Connection, o: ApimOptions): ApimResource[] {
  const gateway = azureGateway(c);
  if (!gateway) throw new NotReadyError('Choose a gateway.');
  const { kind } = c.signIn;
  const unfit = unfitFor(gateway, c);
  if (unfit) throw new NotReadyError(`${unfit} Choose another gateway.`);
  if (kind === 'unknown') throw new NotReadyError('Choose how the system signs people in.');
  const simple = isSimple(gateway);
  const name = gateway.server;
  const { callsPerMinute } = c.protection;
  const guard = [
    checkToken(o),
    onlyHolders(o.holders),
    callsPerMinute > 0 && !simple ? limitCalls(name, callsPerMinute) : '',
  ];
  /** What the system gets instead of the caller's token. */
  const identity =
    kind === 'entra'
      ? [passPerson(o, permissionsOf(c.signIn)), ...introduce(`${gateway.hostname}/${name}`)]
      : [dropToken];
  const common = {
    displayName: `${c.displayName}${markOf(name)}`,
    description: c.description || c.displayName,
    path: name,
    protocols: ['https'],
    subscriptionRequired: false,
    contact: { name: APIM_MAKER },
  };

  if (c.system.kind === 'mcp') {
    const names = callable(c.tools).map((t) => t.name);
    const rules = policy(
      name,
      'Check who asks, and let only approved tools through',
      [...guard, onlyTools(names), ...identity],
      onlyTheirList(names),
    );
    if (simple) {
      // No request gets through before the rules are there, because nothing is open until the last three.
      return [
        {
          path: `/apis/${name}`,
          title: 'Point at the MCP server',
          body: { properties: { ...common, serviceUrl: c.system.url } },
        },
        rules,
        ...['POST', 'GET', 'DELETE'].map((method) => ({
          path: `/apis/${name}/operations/${method.toLowerCase()}`,
          title: `Open it for ${method} requests`,
          body: { properties: { displayName: method, method, urlTemplate: '/' } },
        })),
      ];
    }
    return [
      {
        path: `/backends/${name}`,
        title: 'Point at the MCP server',
        body: { properties: { protocol: 'http', url: c.system.url, type: 'Single' } },
      },
      {
        path: `/apis/${name}`,
        title: 'Publish it',
        body: {
          properties: { ...common, type: 'mcp', backendId: name, mcpProperties: { transportType: 'streamable' } },
        },
      },
      rules,
    ];
  }

  if (!o.spec) throw new NotReadyError('The API description is missing. Upload it again.');
  const rest = `${name}-rest`;
  return [
    {
      path: `/apis/${rest}`,
      title: 'Import the REST API',
      body: {
        properties: {
          format: 'openapi+json',
          value: o.spec,
          displayName: `${c.displayName}${markOf(rest)}`,
          path: rest,
          serviceUrl: c.system.url,
          protocols: ['https'],
          subscriptionRequired: false,
        },
      },
    },
    // The MCP server passes the caller's token on to this API, so nobody can go around the first check.
    policy(rest, 'Check the token here too, and keep it from the system', [
      checkToken(o),
      onlyHolders(o.holders),
      ...identity,
      ...headersFor(c).map(setHeader),
    ]),
    {
      path: `/apis/${name}`,
      title: 'Create the MCP server',
      body: {
        properties: {
          ...common,
          type: 'mcp',
          mcpTools: callable(c.tools).map((t) => ({
            name: t.name,
            description: t.description.slice(0, 1000),
            operationId: `${o.serviceId}/apis/${rest}/operations/${t.name}`,
          })),
        },
      },
    },
    policy(name, 'Check who asks, and limit calls', [...guard, traceBoth]),
  ];
}
