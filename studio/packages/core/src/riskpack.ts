import { approvalStatus, checkConnection } from './checks.ts';
import { CONTROLS, controlsOf, type Has, OWNERS } from './controls.ts';
import { FACTS_CHECKED, factsOf, PURVIEW_CAPABILITIES, type PurviewCapability, STATUS_LABEL } from './facts.ts';
import { ALL_PARTS, calledByCopilot, describeFlow, onlyCowork, ZONE_LABEL } from './flow.ts';
import { listOf, shorten } from './words.ts';
import {
  type AuditEntry,
  azureGateway,
  type Connection,
  isInAgent365,
  isOwnGateway,
  isPublished,
  methodOf,
  type Rules,
} from './model.ts';
import { ACCESS_LABEL, audienceOf, classOf } from './summary.ts';
import { softened, unguarded } from './tools.ts';

const html = (value: unknown) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const HAS: Record<Has, string> = {
  yes: 'Yes',
  partly: 'Partly',
  no: 'No',
  unknown: 'Not proven',
  moot: 'Not needed',
};

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

const time = (iso: string) =>
  `${new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })} UTC`;

const table = (head: string[], rows: string[][]) =>
  `<table><thead><tr>${head.map((h) => `<th>${html(h)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${html(c)}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;

/**
 * The document a security or risk team needs to assess a connection: one self-contained page that prints cleanly. It
 * states what isn't known as plainly as what is.
 */
export function riskPack(
  c: Connection,
  rules: Rules,
  activity: AuditEntry[],
  others: readonly Connection[] = [],
  generatedAt = new Date(),
): string {
  const facts = factsOf(c);
  const flow = describeFlow(c);
  const checks = checkConnection(c, rules, others);
  const on = c.tools.filter((t) => t.enabled);
  const open = unguarded(c);
  const doubtful = new Map(softened(on).map(({ tool, sounds }) => [tool.name, sounds]));
  const refused = c.tools.filter((t) => t.mark === 'refused');
  const status = approvalStatus(c, generatedAt);
  const approval = {
    none: 'Not approved yet.',
    valid: `Approved by ${c.approval?.by.name} on ${day(c.approval?.at ?? generatedAt.toISOString())}, valid until ${day(c.approval?.until ?? generatedAt.toISOString())}.${c.approval?.self ? ' The approver also submitted it.' : ''}`,
    changed: 'The connection changed after it was approved, so that approval no longer applies.',
    expired: 'The approval has expired.',
  }[status];
  const aiGateway = isPublished(c) && azureGateway(c)?.kind !== 'api-management';
  const known = isInAgent365(c);
  const checked = known && methodOf(c) !== 'ready';
  const eachCall = ({ id, gateway }: PurviewCapability) => {
    if (known) {
      const does = { audit: 'Recorded', 'tool-check': checked ? 'By Defender' : '' }[id];
      return does || STATUS_LABEL['not-documented'];
    }
    if (!aiGateway) return 'Not on this path';
    const needsChecks = id === 'audit' || id === 'tool-check';
    return needsChecks && c.protection.purview === 'off' ? 'Switched off' : STATUS_LABEL[gateway];
  };
  const purview = PURVIEW_CAPABILITIES.map((p) => [
    p.name,
    STATUS_LABEL[p.cowork],
    STATUS_LABEL[p.chat],
    eachCall(p),
    p.note,
  ]);
  const narrow = onlyCowork(c);
  const controls = controlsOf(c);
  const unknown = [
    ...(c.business.dataRegion ? [] : ['Where the system stores its data has not been recorded.']),
    ...(c.business.thirdParties ? [] : ['Companies that process data for the supplier have not been recorded.']),
    ...(facts.warning ? [facts.warning] : []),
    ...facts.extras
      .filter((e) => e.status !== 'released' && (!e.only || (e.only === 'azure' ? isPublished(c) : aiGateway)))
      .map((e) => `${e.label}: ${STATUS_LABEL[e.status].toLowerCase()}. ${e.note}`),
    "Purview's records name the tools that Copilot used. They never hold what was sent to a tool or what came back.",
    ...(narrow ? [] : ["Microsoft doesn't say yet how Purview covers conversations in Autopilot and Code."]),
  ];

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Risk pack: ${html(c.displayName)}</title>
<style>
  body { font: 15px/1.5 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; color: #17253d; max-width: 960px; margin: 40px auto; padding: 0 24px; }
  h1 { font: 500 34px/1.15 "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif; color: #0e1726; letter-spacing: -0.02em; margin: 8px 0; }
  h2 { font-weight: 600; font-size: 19px; color: #0e1726; margin: 32px 0 8px; }
  .eyebrow { font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; font-weight: 600; color: #616161; }
  table { border-collapse: collapse; width: 100%; margin: 8px 0; }
  th, td { text-align: left; vertical-align: top; padding: 8px 10px; border-bottom: 1px solid #e1e4ea; }
  th { font-size: 12px; font-weight: 600; color: #4a5568; }
  .route { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 12px 0; }
  .route div { border: 1px solid #c9d3e3; border-radius: 12px; padding: 8px 14px; }
  .route small { display: block; color: #616161; }
  li { margin: 4px 0; }
  @media print { body { margin: 0; max-width: none; } h2 { break-after: avoid; } tr { break-inside: avoid; } }
</style>
</head>
<body>
<p class="eyebrow">Risk pack, made ${html(day(generatedAt.toISOString()))}</p>
<h1>${html(c.displayName)}</h1>
<p>${html(c.description)}</p>
<p><strong>${html(approval)}</strong></p>

<h2>Summary</h2>
${table(
  ['Question', 'Answer'],
  [
    ['Why people need it', c.business.purpose || 'Not recorded'],
    ['Who answers for it', c.business.owner ? `${c.business.owner.name} (${c.business.owner.upn})` : 'Not recorded'],
    ['Kind of data', classOf(c)],
    ['Who can use it', audienceOf(c, 'its maker')],
    ['Where in Copilot', narrow ? `Cowork. ${narrow}` : ALL_PARTS],
    ['Who the system sees', `${flow.identity.label}. ${flow.identity.detail}`],
    [
      'Path',
      `${facts.title}${facts.method ? `, ${facts.method.title.charAt(0).toLowerCase()}${facts.method.title.slice(1)}` : ''} (${STATUS_LABEL[facts.status].toLowerCase()}). ${facts.line}`,
    ],
    ...(c.system.builtFrom.length ? [['Built from', listOf(c.system.builtFrom.map((p) => p.name))]] : []),
    [
      'System address',
      methodOf(c) === 'registered' && known
        ? 'Kept by Agent 365'
        : c.gateway?.kind === 'other'
          ? 'Kept by the gateway'
          : c.system.url,
    ],
    ['Address Copilot calls', calledByCopilot(c)],
    ['Where the system stores data', c.business.dataRegion || 'Not recorded'],
    ['Companies that process the data', c.business.thirdParties || 'Not recorded'],
  ],
)}

<h2>Route of a request</h2>
<div class="route">${flow.nodes
    .map(
      (n) =>
        `<div>${html(n.label)}<small>${html(n.place ?? ZONE_LABEL[n.zone])}${n.detail ? ` · ${html(n.detail)}` : ''}</small></div>`,
    )
    .join('<span aria-hidden="true">→</span>')}</div>
${table(
  ['From', 'To', 'What travels'],
  flow.links.map((l) => [
    flow.nodes.find((n) => n.id === l.from)?.label ?? l.from,
    flow.nodes.find((n) => n.id === l.to)?.label ?? l.to,
    l.label,
  ]),
)}

<h2>Approved tools (${on.length} of ${c.tools.length})</h2>
${c.tools.length ? '' : '<p>Nobody knows its tools. It lists them only after a sign-in with the supplier.</p>'}
${table(
  ['Tool', 'What it does', 'Effect', 'Decided by'],
  on.map((t) => [
    t.held ? `${t.name} (on hold)` : t.name,
    shorten(t.description, 400),
    ACCESS_LABEL[t.access],
    doubtful.has(t.name)
      ? `A person, although it sounds as if it ${ACCESS_LABEL[doubtful.get(t.name)!].toLowerCase()}`
      : { server: 'The server', studio: "The Studio's reading of its name", person: 'A person' }[t.accessFrom],
  ]),
)}
${
  open.length
    ? `<p><strong>Not approved, but still reachable:</strong> ${html(open.map((t) => `${t.name} (${ACCESS_LABEL[t.access].toLowerCase()})`).join(', '))}. ${
        checked
          ? 'An administrator can block them in the admin center.'
          : isOwnGateway(c.path)
            ? 'Take them off the list at the gateway.'
            : "No gateway hides tools on this path, so only the system's own permissions can stop someone from using them."
      }</p>`
    : ''
}
${
  refused.length ? `<p><strong>Refused by a reviewer:</strong> ${html(refused.map((t) => t.name).join(', '))}.</p>` : ''
}

<h2>What can be observed, secured and governed</h2>
${table(
  ['Control', 'By', 'In place', 'What it means', 'How we know'],
  CONTROLS.map(({ id, owner, title }) => {
    const { has, text, note, status, seen, source } = controls[id];
    const known = [seen ? `Seen in a real tenant: ${seen}` : '', source ? `${source.label}.` : ''].filter(Boolean);
    return [
      title,
      OWNERS[owner],
      `${HAS[has]}${text === HAS[has] ? '' : `: ${text.toLowerCase()}`}`,
      `${note}${status && status !== 'released' ? ` ${STATUS_LABEL[status]}.` : ''}`,
      known.join(' ') || 'By how the path works.',
    ];
  }),
)}

<h2>Microsoft Purview</h2>
${table(['Capability', 'Conversation in Cowork', 'Conversation in Chat', 'Each single call', 'Note'], purview)}

<h2>Checks</h2>
${table(
  ['Result', 'Check', 'Detail'],
  checks.map((k) => [{ stop: 'Must fix', warn: 'Note', info: 'Good to know', ok: 'Pass' }[k.level], k.title, k.detail]),
)}

<h2>Evidence</h2>
${
  c.evidence.length
    ? table(
        ['When', 'What', 'Result', 'By'],
        c.evidence.map((e) => [time(e.at), e.title, { pass: 'Pass', fail: 'Fail', info: 'Note' }[e.result], e.by]),
      )
    : '<p>No tests have been recorded yet.</p>'
}

<h2>Not known, or worth asking</h2>
<ul>${unknown.map((u) => `<li>${html(u)}</li>`).join('')}</ul>

<h2>History</h2>
${table(
  ['When', 'Who', 'What'],
  activity.slice(0, 100).map((a) => [time(a.at), a.who.name, `${a.action}${a.detail ? `: ${a.detail}` : ''}`]),
)}

<h2>Sources</h2>
<ul>${facts.sources.map((s) => `<li><a href="${html(s.url)}">${html(s.label)}</a>, updated ${html(day(s.updated))}</li>`).join('')}</ul>
<p>Product facts were last checked on ${html(day(FACTS_CHECKED))}. This page describes a configuration. It is not legal advice or a certification.</p>
</body>
</html>
`;
}
