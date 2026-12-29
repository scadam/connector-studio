import { azureGateway, type Connection } from './model.ts';
import { headersFor, NotReadyError } from './gateway.ts';
import { INNER_TRACE_HEADER } from './route.ts';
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
  /** Client ID of the app that stands for the gateway's own API. */
  audience: string;
  scope: string;
  spec?: string;
}

const xml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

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

const limitCalls = (perMinute: number) =>
  `<rate-limit-by-key calls="${perMinute}" renewal-period="60" counter-key="@(((Jwt)context.Variables["jwt"]).Claims.GetValueOrDefault("oid", ""))" />`;

/** The token was meant for the gateway. The system behind it never sees it. */
const dropToken = '<set-header name="Authorization" exists-action="delete" />';

const setHeader = ({ name, value }: { name: string; value: string }) =>
  `<set-header name="${xml(name)}" exists-action="override"><value>${xml(value)}</value></set-header>`;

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
        var approved = new string[] { ${names.map((name) => `"${name}"`).join(', ')} };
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

const policy = (api: string, title: string, inbound: string[]): ApimResource => ({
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
  <outbound><base /></outbound>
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
  if (c.signIn.kind !== 'none') {
    throw new NotReadyError(
      'The Studio publishes systems without a sign-in on API Management. For a protected system, choose an Azure AI Gateway, which passes the person on.',
    );
  }
  const name = gateway.server;
  const { callsPerMinute } = c.protection;
  const guard = [checkToken(o), callsPerMinute > 0 ? limitCalls(callsPerMinute) : ''];
  const common = {
    type: 'mcp',
    displayName: c.displayName,
    description: c.description || c.displayName,
    path: name,
    protocols: ['https'],
    subscriptionRequired: false,
  };

  if (c.system.kind === 'mcp') {
    return [
      {
        path: `/backends/${name}`,
        title: 'Point at the MCP server',
        body: { properties: { protocol: 'http', url: c.system.url, type: 'Single' } },
      },
      {
        path: `/apis/${name}`,
        title: 'Publish it',
        body: { properties: { ...common, backendId: name, mcpProperties: { transportType: 'streamable' } } },
      },
      policy(name, 'Check the token, limit calls and refuse other tools', [
        ...guard,
        dropToken,
        onlyTools(callable(c.tools).map((t) => t.name)),
      ]),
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
          displayName: `${c.displayName} (REST)`,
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
      dropToken,
      ...headersFor(c).map(setHeader),
    ]),
    {
      path: `/apis/${name}`,
      title: 'Create the MCP server',
      body: {
        properties: {
          ...common,
          mcpTools: callable(c.tools).map((t) => ({
            name: t.name,
            description: t.description.slice(0, 1000),
            operationId: `${o.serviceId}/apis/${rest}/operations/${t.name}`,
          })),
        },
      },
    },
    policy(name, 'Check the token and limit calls', [...guard, traceBoth]),
  ];
}
