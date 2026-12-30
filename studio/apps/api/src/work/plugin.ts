import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Connector, PluginBundle } from '@studio/core';
import { AzureError, Fixable, type Microsoft, patiently } from '@studio/microsoft';
import { icons } from './icons.ts';
import type { Steps } from './steps.ts';
import { isBusy, type RunWiqd } from './wiqd.ts';

/** Name of the environment variable that carries a client secret to WIQD. It is never written to a file. */
const SECRET = 'SECRET_COPILOT_CLIENT';
const SECRET_DAYS = 180;
/** Stands in for a sign-in reference that only exists once the plugin has been deployed. */
const LATER = 'set-on-deployment';

export interface Outcome {
  titleId?: string;
  appId?: string;
  /** What Copilot itself calls the plugin. */
  copilotId?: string;
  shareLink?: string;
  connectorId?: string;
  /** When the sign-in of a connection that Microsoft runs ends. */
  until?: string;
  detail?: string;
  references?: { connectionId: string; id: string; hash: string; until: string }[];
  package?: { sha256: string; bytes: number; base64?: string };
}

type OAuth = Extract<Connector['auth'], { type: 'oauth' }>;
const variable = (index: number) => `MCP_AUTH_${index + 1}`;

const sharedWith = ({ scope, emails }: PluginBundle['share']) =>
  scope === 'tenant' ? 'Everyone' : emails.length === 1 ? '1 person' : `${emails.length} people`;

export const readEnv = (text: string): Record<string, string> =>
  Object.fromEntries([...text.matchAll(/^([A-Z0-9_]+)=(.*)$/gm)].map((m) => [m[1]!, m[2]!.trim()]));

/** The lifecycle action that stores how people sign in to a connection, in the form WIQD's own guide prescribes. */
export function registration(name: string, url: string, auth: OAuth, output: string, withSecret: boolean): string {
  const values: [string, string][] = [
    ['name', name],
    ['appId', '${{TEAMS_APP_ID}}'],
    // Cowork looks the registration up under a different app ID than the one above, so it must be open to any app.
    ['applicableToApps', 'AnyApp'],
    ['clientId', auth.clientId],
    ...(withSecret ? ([['clientSecret', `\${{${SECRET}}}`]] as [string, string][]) : []),
    ['authorizationUrl', auth.authorizationUrl],
    ['tokenUrl', auth.tokenUrl],
    ['refreshUrl', auth.tokenUrl],
    ['scope', auth.scopes.join(',')],
    ['flow', 'authorizationCode'],
    ['identityProvider', 'Custom'],
    ['tokenExchangeMethodType', 'PostRequestBody'],
    ['baseUrl', url],
  ];
  return [
    '  - uses: oauth/register',
    '    with:',
    ...values.map(([key, value]) => `      ${key}: ${JSON.stringify(value)}`),
    `      isPKCEEnabled: ${!withSecret}`,
    '    writeToEnvironmentFile:',
    `      configurationId: ${output}`,
  ].join('\n');
}

/**
 * What WIQD does when it deploys: create the app, register the sign-in of its connections, build the package, check it
 * and hand it to Microsoft 365. This order is the only one that works. `wiqd plugin create` writes the same file, but
 * only for somebody who signed in by hand.
 */
export const lifecycle = (name: string, registrations: string[] = []): string =>
  `version: v1.12

environmentFolderPath: ./env

provision:
  - uses: teamsApp/create
    with:
      name: ${name}
    writeToEnvironmentFile:
      teamsAppId: TEAMS_APP_ID
${registrations.map((r) => `${r}\n`).join('')}  - uses: teamsApp/zipAppPackage
    with:
      manifestPath: ./appPackage/manifest.json
      outputZipPath: ./appPackage/build/appPackage.\${{TEAMSFX_ENV}}.zip
      outputFolder: ./appPackage/build
  - uses: teamsApp/validateAppPackage
    with:
      appPackagePath: ./appPackage/build/appPackage.\${{TEAMSFX_ENV}}.zip
  - uses: teamsApp/update
    with:
      appPackagePath: ./appPackage/build/appPackage.\${{TEAMSFX_ENV}}.zip
  - uses: copilotAgent/publish
    with:
      appPackagePath: ./appPackage/build/appPackage.\${{TEAMSFX_ENV}}.zip
      scope: \${{AGENT_SCOPE}}
    writeToEnvironmentFile:
      titleId: M365_TITLE_ID
      appId: M365_APP_ID
      shareLink: SHARE_LINK
`;

/** What people see of a plugin in the store. WIQD adds its skills and connections. */
export const manifestOf = (bundle: PluginBundle, accentColor: string) => ({
  $schema: 'https://developer.microsoft.com/en-us/json-schemas/teams/v1.31/MicrosoftTeams.schema.json',
  manifestVersion: '1.31',
  version: bundle.version,
  id: '${{TEAMS_APP_ID}}',
  developer: {
    name: bundle.publisher.name,
    websiteUrl: bundle.publisher.website,
    privacyUrl: bundle.publisher.privacy,
    termsOfUseUrl: bundle.publisher.terms,
  },
  icons: { color: 'color.png', outline: 'outline.png' },
  name: { short: bundle.name, full: bundle.name },
  description: { short: bundle.summary, full: bundle.description },
  accentColor,
  validDomains: [],
});

export const secretEnds = () => new Date(Date.now() + SECRET_DAYS * 86_400_000).toISOString();

/** A credential for the tenant's own Copilot app. Returns an empty string when a policy forbids secrets. */
export async function newSecret(microsoft: Microsoft, clientId: string): Promise<string> {
  try {
    const { secretText } = await microsoft.graph<{ secretText: string }>(
      'POST',
      `/v1.0/applications(appId='${clientId}')/addPassword`,
      { passwordCredential: { displayName: 'Copilot sign-in', endDateTime: secretEnds() } },
    );
    return secretText;
  } catch (error) {
    if (!(error instanceof AzureError)) throw error;
    if (/policy|not allowed/i.test(`${error.code} ${error.message}`)) return '';
    if (error.status === 403) {
      throw new Fixable('Only an administrator can set up sign-in for a new connection.', 'Ask one to deploy it once.');
    }
    throw error;
  }
}

/** Without a secret, people sign in with PKCE, which Microsoft Entra allows only for a single-page app address. */
async function useSecretless(microsoft: Microsoft, clientId: string): Promise<void> {
  const at = `/v1.0/applications(appId='${clientId}')`;
  type Uris = { redirectUris: string[] };
  const { web, spa } = await microsoft.graph<{ web: Uris; spa: Uris }>('GET', `${at}?$select=web,spa`);
  const moving = web.redirectUris.filter((u) => u.startsWith('https://teams.microsoft.com/'));
  if (!moving.length) return;
  await microsoft.graph('PATCH', at, { web: { redirectUris: web.redirectUris.filter((u) => !moving.includes(u)) } });
  await microsoft.graph('PATCH', at, { spa: { redirectUris: [...spa.redirectUris, ...moving] } });
}

const readable = (args: string[]) => `wiqd ${args.map((a) => (/[\s$]/.test(a) ? `"${a}"` : a)).join(' ')}`;

/** Has WIQD fill a plugin project, then package it or deploy it. */
export async function handlePlugin(
  microsoft: Microsoft,
  wiqd: RunWiqd,
  project: string,
  kind: 'plugin.package' | 'plugin.deploy',
  bundle: PluginBundle,
  steps: Steps,
): Promise<Outcome> {
  const at = (...parts: string[]) => join(project, ...parts);
  const { color, outline, accent } = icons(bundle.name);
  const references = bundle.connectors.flatMap(({ auth }, i) =>
    auth.type === 'oauth' ? [`${variable(i)}=${auth.reference}`] : [],
  );
  mkdirSync(at('env'));
  mkdirSync(at('appPackage', 'tools'), { recursive: true });
  writeFileSync(at('m365agents.yml'), lifecycle(bundle.slug));
  writeFileSync(at('appPackage', 'manifest.json'), `${JSON.stringify(manifestOf(bundle, accent), null, 2)}\n`);
  writeFileSync(at('appPackage', 'color.png'), color);
  writeFileSync(at('appPackage', 'outline.png'), outline);
  writeFileSync(
    at('env', '.env.dev'),
    `${[
      'TEAMSFX_ENV=dev',
      'AGENT_SCOPE=shared',
      `TEAMS_APP_ID=${bundle.known.appId}`,
      `M365_TITLE_ID=${bundle.known.titleId}`,
      ...references,
    ].join('\n')}\n`,
  );

  await steps.run('skills', 'wiqd plugin add skill', async () => {
    for (const skill of bundle.skills) {
      await wiqd(['plugin', 'add', 'skill', '--name', skill.name, '--folder', project]);
      const file = at('appPackage', 'skills', skill.name, 'SKILL.md');
      if (!existsSync(file)) throw new Fixable(`WIQD didn't create the skill ${skill.name}.`);
      writeFileSync(file, skill.markdown);
    }
  });

  await steps.run('connections', 'wiqd plugin add connector', async () => {
    for (const [index, c] of bundle.connectors.entries()) {
      const api = c.kind === 'openapi';
      const common = ['--name', c.name, '--description', c.description, '--folder', project];
      // Microsoft calls a REST API in a plugin a developer preview, so WIQD wants to hear that it is meant.
      common.push(...(api ? ['--kind', 'openapi', '--dev-preview'] : ['--url', c.url]));
      if (c.tools.length && !api) {
        const list = `tools/${c.key}.json`;
        writeFileSync(at('appPackage', list), `${JSON.stringify({ tools: c.tools }, null, 2)}\n`);
        common.push('--tool-description', list);
      }
      // A package made without deploying can't use variables, so it holds the reference itself.
      const reference = kind === 'plugin.package' ? LATER : `\${{${variable(index)}}}`;
      await wiqd(['plugin', 'add', 'connector', ...common, ...authArguments(c.auth, reference)]);
    }
    renameConnectors(at('appPackage', 'manifest.json'), bundle);
  });

  const validate = ['plugin', 'validate', '--mode', 'source', '--env', 'dev'];
  await steps.run('validate', readable(validate), () => wiqd([...validate, '--path', project]));

  if (kind === 'plugin.package') {
    const zip = at(`${bundle.slug}.zip`);
    const pack = ['plugin', 'package', '--offline', '--env', 'dev'];
    await steps.run('package', readable(pack), () => wiqd([...pack, '--path', project, '--output', zip]));
    const unsigned = bundle.connectors.some(({ auth }) => auth.type === 'oauth' && !auth.reference);
    return { package: read(zip), detail: unsigned ? 'Sign-in is added when you deploy it.' : '' };
  }
  return deployPlugin(microsoft, wiqd, bundle, project, steps);
}

/** WIQD makes each connection's ID from its name, which can be too long for some AI models. See connectorKeys. */
function renameConnectors(file: string, bundle: PluginBundle): void {
  const manifest = JSON.parse(readFileSync(file, 'utf8')) as { agentConnectors?: { id: string }[] };
  for (const [i, c] of (manifest.agentConnectors ?? []).entries()) c.id = bundle.connectors[i]?.key ?? c.id;
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
}

async function deployPlugin(
  microsoft: Microsoft,
  wiqd: RunWiqd,
  bundle: PluginBundle,
  project: string,
  steps: Steps,
): Promise<Outcome> {
  const waiting = bundle.connectors.flatMap((c, index) =>
    c.auth.type === 'oauth' && !c.auth.reference ? [{ ...c, auth: c.auth, index }] : [],
  );
  let secret = '';
  let until = '';
  await steps.run('sign-in', waiting.length ? 'oauth/register' : 'Already set up', async () => {
    if (!waiting.length) return;
    const own = waiting.find((c) => c.auth.ownClient);
    if (own) {
      secret = await newSecret(microsoft, own.auth.clientId);
      if (secret) until = secretEnds();
      else await useSecretless(microsoft, own.auth.clientId);
    }
    const registrations = waiting.map((c) => {
      const name = `${bundle.slug}-${c.index + 1}-oauth`;
      return registration(name, c.url, c.auth, variable(c.index), c.auth.ownClient && Boolean(secret));
    });
    writeFileSync(join(project, 'm365agents.yml'), lifecycle(bundle.slug, registrations));
  });

  const provision = ['plugin', 'provision', '--env', 'dev'];
  const made = await steps.run('deploy', readable(provision), (say) =>
    patiently(
      () =>
        wiqd<{ deepLink?: string }>([...provision, '--path', project], {
          timeoutMs: 900_000,
          ...(secret ? { env: { [SECRET]: secret } } : {}),
        }),
      { minutes: 4, every: 30_000, worth: isBusy, onWait: () => say('Microsoft is busy. Trying again') },
    ),
  );
  const env = readEnv(readFileSync(join(project, 'env', '.env.dev'), 'utf8'));
  const missing = waiting.filter((c) => !env[variable(c.index)]);
  if (!env.M365_TITLE_ID || missing.length) {
    throw new Fixable(
      missing.length
        ? `WIQD didn't set up sign-in for ${missing.map((c) => c.name).join(', ')}.`
        : 'WIQD deployed no plugin.',
    );
  }

  const { scope, emails } = bundle.share;
  const share = ['plugin', 'share', '--env', 'dev', '--scope', scope];
  const shared = await steps.run(
    'share',
    readable(share),
    () =>
      wiqd<{ deepLink?: string }>([
        ...share,
        '--path',
        project,
        ...(scope === 'users' ? ['--email', emails.join(',')] : []),
      ]),
    sharedWith(bundle.share),
  );

  const built = join(project, 'appPackage', 'build');
  const zip = existsSync(built) ? readdirSync(built).find((n) => /^appPackage.*\.zip$/.test(n)) : undefined;
  return {
    titleId: env.M365_TITLE_ID,
    appId: env.TEAMS_APP_ID ?? '',
    copilotId: env.M365_APP_ID ?? '',
    shareLink: made.deepLink ?? shared.deepLink ?? '',
    detail: until ? `People sign in with a credential that lasts until ${until.slice(0, 10)}.` : '',
    references: waiting.map((c) => ({
      connectionId: c.id,
      id: env[variable(c.index)]!,
      hash: c.auth.hash,
      until: c.auth.ownClient ? until : '',
    })),
    ...(zip ? { package: read(join(built, zip)) } : {}),
  };
}

function authArguments(auth: Connector['auth'], reference: string): string[] {
  switch (auth.type) {
    case 'none':
      return ['--auth-type', 'none'];
    case 'dcr':
      return ['--auth-type', 'dcr'];
    case 'vault':
      return ['--auth-reference-id', auth.reference];
    case 'oauth':
      return ['--auth-type', 'oauth', '--auth-reference-id', (reference === LATER && auth.reference) || reference];
  }
}

function read(path: string): NonNullable<Outcome['package']> {
  if (!existsSync(path)) throw new Fixable(`WIQD reported success but ${basename(path)} isn't there.`);
  const bytes = readFileSync(path);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  // The Studio keeps small packages for download. Larger ones stay with Microsoft 365 only.
  return { sha256, bytes: bytes.length, ...(bytes.length < 1_400_000 ? { base64: bytes.toString('base64') } : {}) };
}

export async function withdraw(wiqd: RunWiqd, titleId: string, steps: Steps): Promise<Outcome> {
  const args = ['plugin', 'delete', '--title-id', titleId, '--yes'];
  await steps.run('withdraw', readable(args), () => wiqd(args));
  return {};
}
