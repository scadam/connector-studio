// Stands in for WIQD: it answers like the real one and writes the same files, but reaches nothing.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const option = (name) => args[args.indexOf(`--${name}`) + 1] ?? '';
const say = (data) => console.log(JSON.stringify({ status: 'success', data }));
const refuse = (message, code) => {
  console.log(JSON.stringify({ status: 'error', error: { message, code } }));
  process.exit(1);
};
const { M365_REFRESH_TOKEN: signIn = '', FAKE_LOG: log } = process.env;
const command = args
  .filter((a) => !a.startsWith('--'))
  .slice(0, 3)
  .join(' ');
// The test says where, because WIQD gets nothing else from the Studio.
if (signIn.startsWith('{')) {
  const { file } = JSON.parse(signIn);
  appendFileSync(file, `${JSON.stringify({ command, args, env: process.env, cwd: process.cwd() })}\n`);
}
if (command.startsWith('eula')) say({});
else if (signIn === 'ended') refuse('Human sign-in is required.', 'AUTH_REQUIRED');
else if (command.startsWith('auth status')) {
  say({ providers: [{ provider: 'Microsoft 365 (wiqd core)', status: 'signed in', detail: 'admin@contoso.com' }] });
} else if (command === 'plugin add skill') {
  const folder = join(option('folder'), 'appPackage', 'skills', option('name'));
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'SKILL.md'), '');
  say({});
} else if (command === 'plugin add connector') {
  const file = join(option('folder'), 'appPackage', 'manifest.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  manifest.agentConnectors = [
    ...(manifest.agentConnectors ?? []),
    { id: 'made-by-wiqd', auth: option('auth-reference-id') },
  ];
  writeFileSync(file, JSON.stringify(manifest));
  say({});
} else if (command.startsWith('plugin provision')) {
  const project = option('path');
  const yaml = readFileSync(join(project, 'm365agents.yml'), 'utf8');
  const manifest = readFileSync(join(project, 'appPackage', 'manifest.json'), 'utf8');
  appendFileSync(join(project, 'env', '.env.dev'), 'M365_TITLE_ID=T_new\nM365_APP_ID=A_new\n');
  for (const [, name] of yaml.matchAll(/configurationId: (\S+)/g))
    appendFileSync(join(project, 'env', '.env.dev'), `${name}=auth-1\n`);
  say({
    deepLink: `https://copilot.example/${encodeURIComponent(yaml.match(/uses: \S+/g).join(','))}/${encodeURIComponent(manifest)}`,
  });
} else say({});
if (log) appendFileSync(log, command);
