import { ALL_PARTS, endpointOf, isReady, onlyCowork } from './flow.ts';
import { identityOf } from './identity.ts';
import {
  type Connection,
  type ConnectionInput,
  isInAgent365,
  isInside,
  isMade,
  isManaged,
  isOwnGateway,
  isPublished,
  isSimple,
  methodOf,
  type Plugin,
  type PluginInput,
  type Rules,
} from './model.ts';
import { factsOf, PATH_FACTS, registrationOf } from './facts.ts';
import { endsSoon } from './plugin.ts';
import { recommendPaths } from './recommend.ts';
import { ACCESS_LABEL, audienceOf } from './summary.ts';
import { hash } from './fingerprint.ts';
import {
  callable,
  changesData,
  needsView,
  passesViews,
  refusedElsewhere,
  softened,
  toolTitle,
  unguarded,
} from './tools.ts';
import { atSupplier } from './visit.ts';
import { count } from './words.ts';

export interface Check {
  id: string;
  /** "info" is a fact to know: nothing is wrong, and nothing is guaranteed either. */
  level: 'stop' | 'warn' | 'info' | 'ok';
  title: string;
  detail: string;
  /** Which step of the connection flow fixes it. */
  step?: 'system' | 'path' | 'access' | 'tools' | 'review';
}

/** A gateway that gets registered in Agent 365 is still the same one, so that changes nothing about an approval. */
const routeOf = (c: ConnectionInput) => (isOwnGateway(c.path) ? (isInside(c) ? 'private' : 'gateway') : c.path);

/** What else a sign-in needs. It is left out where there is nothing, so that older approvals still count. */
const moreOf = ({ keys, headers, tokenParameters }: ConnectionInput['signIn']) =>
  keys.length > 1 || keys[0]?.format.replace('{}', '') || headers.length || tokenParameters.length
    ? { keys, headers, tokenParameters }
    : undefined;

/**
 * Everything a reviewer agreed to. If any of it changes, the approval no longer applies. Wording changes to the name or
 * description don't affect it.
 */
export function securityHash(c: ConnectionInput): string {
  return hash({
    system: { kind: c.system.kind, url: c.system.url },
    path: routeOf(c),
    gateway:
      c.gateway &&
      (c.gateway.kind === 'other'
        ? { product: c.gateway.product }
        : { id: c.gateway.id, server: c.gateway.server, namespace: c.gateway.namespace }),
    signIn: {
      kind: c.signIn.kind,
      issuer: c.signIn.issuer,
      token: c.signIn.tokenEndpoint,
      scopes: [...c.signIn.scopes].sort(),
      client: c.signIn.clientId,
      header: c.signIn.keys[0]?.name ?? '',
      more: moreOf(c.signIn),
    },
    tools: c.tools
      .filter((t) => t.enabled)
      .map((t) => [t.name, t.access, t.fingerprint])
      .sort(),
    protection: { purview: c.protection.purview, limit: c.protection.callsPerMinute, label: c.protection.label?.id },
    audience: { kind: c.audience.kind, groups: c.audience.groups.map((g) => g.id).sort() },
    data: c.business.dataClass,
  });
}

export type ApprovalStatus = 'none' | 'valid' | 'changed' | 'expired';

export function approvalStatus(c: Connection, now = new Date()): ApprovalStatus {
  if (!c.approval) return 'none';
  if (c.approval.hash !== securityHash(c)) return 'changed';
  return new Date(c.approval.until) <= now ? 'expired' : 'valid';
}

/**
 * Checks a connection against the organization's rules and the platform's limits. "stop" blocks approval. With the
 * other connections, it also says when somebody refused one of its tools there.
 */
export function checkConnection(
  c: ConnectionInput & { id?: string },
  rules: Rules,
  others: readonly Connection[] = [],
): Check[] {
  const checks: Check[] = [];
  const add = (level: Check['level'], id: string, title: string, detail: string, step: Check['step']) =>
    checks.push({ id, level, title, detail, step });

  const on = callable(c.tools);
  const own = isOwnGateway(c.path);
  const published = isPublished(c);
  const sensitive = c.business.dataClass === 'confidential' || c.business.dataClass === 'highly-confidential';
  if (c.demo) {
    add(
      'info',
      'demo',
      'A demo with made-up data',
      'Its tools may change records on any path, because none of them are real.',
      'system',
    );
  }

  const advice = recommendPaths(c, rules).find((a) => a.path === c.path);
  if (advice?.fit === 'no') {
    add('stop', 'path', `“${PATH_FACTS[c.path].title}” can't be used here`, advice.reasons[0] ?? '', 'path');
  } else if (own && !c.gateway) {
    add('stop', 'gateway', 'No gateway chosen', 'Choose which gateway the calls pass through.', 'path');
  } else if (c.path === 'registered' && !registrationOf(c.gateway).registers) {
    add('stop', 'gateway', "This gateway can't be registered", registrationOf(c.gateway).how, 'path');
  } else {
    add('ok', 'path', `Path: ${PATH_FACTS[c.path].title}`, factsOf(c).line, 'path');
  }

  /** A server in Agent 365 that nobody has built yet, or that hasn't let the Studio in. */
  const closed = isInAgent365(c) && c.system.builtFrom.length > 0 && !(c.signIn.scopes.length && c.tools.length);
  if (closed) {
    const [title, detail] = {
      composed: ['Not built yet', 'Agent 365 has to build the server first.'],
      registered: ['Not registered yet', 'Agent 365 has to take it in first.'],
      ready: ['Its tools are not known yet', 'Agent 365 has to let this Studio in first.'],
      connected: ['', ''],
    }[methodOf(c)] as [string, string];
    add('stop', 'sign-in', title, detail, 'system');
  } else if (c.signIn.kind === 'unknown') {
    add('stop', 'sign-in', 'Sign-in not set', 'Choose how the system signs people in.', 'access');
  } else if (c.signIn.kind === 'entra' && !c.signIn.scopes.length) {
    add('stop', 'sign-in', 'Permission missing', 'Enter the permission (scope) that the system expects.', 'access');
  } else if (c.signIn.kind === 'oauth' && isReady(c) && !(c.signIn.clientId && c.signIn.tokenEndpoint)) {
    add(
      'stop',
      'sign-in',
      'Sign-in incomplete',
      "Enter the client ID and addresses from the supplier's app.",
      'access',
    );
  } else if (
    c.signIn.kind === 'oauth' &&
    published &&
    !(c.signIn.clientId && c.signIn.tokenEndpoint && c.signIn.scopes.length)
  ) {
    add(
      'stop',
      'sign-in',
      'Sign-in incomplete',
      "Enter the client ID, the token address and the permission of the supplier's app.",
      'access',
    );
  } else {
    const seen = {
      person: 'The system sees the person who asked',
      shared: 'The system sees one shared account',
      nobody: 'The system asks nobody to sign in',
    };
    const { who } = identityOf(c);
    const means = {
      person: 'Their own permissions apply.',
      shared: "Everybody gets what that account may see, and the system can't tell who asked.",
      nobody: sensitive ? 'So its own permissions protect nothing.' : '',
    };
    const fine = who === 'person' || (who === 'nobody' && !sensitive);
    add(fine ? 'ok' : 'warn', 'sign-in', seen[who], means[who], 'access');
  }

  if (c.audience.kind === 'groups' && !c.audience.groups.length) {
    add('stop', 'audience', 'No group chosen', 'Choose at least one group.', 'access');
  } else if (published && c.audience.kind === 'everyone') {
    add(
      'stop',
      'audience',
      'Choose a group',
      'Your gateway gives access to groups. Pick your all-employees group.',
      'access',
    );
  } else {
    add('ok', 'audience', `For: ${audienceOf(c)}`, '', 'access');
  }

  const unseen = !c.tools.length && c.path === 'direct' && atSupplier(c.signIn);
  if (unseen && !rules.approvedOnly) {
    // No gateway could hide a tool on this path, so what the supplier allows each person counts anyway.
    add(
      'warn',
      'tools',
      'Nobody knows its tools',
      'It lists them only after a sign-in. Copilot can use whatever the supplier lets each person use.',
      'tools',
    );
  } else if (!on.length && !closed) {
    add('stop', 'tools', 'No tools switched on', 'Switch on at least one tool.', 'tools');
  } else {
    const changing = on.filter((t) => t.access !== 'read').length;
    add(
      'ok',
      'tools',
      `${count(on.length, 'tool')} switched on`,
      changing ? `${changing} can change data.` : 'All read-only.',
      'tools',
    );
  }
  const [soft, ...softer] = softened(on);
  if (soft) {
    add(
      'warn',
      'relabeled',
      `Relabeled by its maker: ${toolTitle(soft.tool)}${softer.length ? ` and ${softer.length} more` : ''}`,
      `From "${ACCESS_LABEL[soft.sounds]}", by its name, to "${ACCESS_LABEL[soft.tool.access]}". Its server doesn't say what it does.`,
      'tools',
    );
  }
  // Also one that was refused here, and that somebody switched on again. Whoever approves should know.
  const refused = new Map([
    ...refusedElsewhere({ ...c, tools: on }, others).map(
      ({ tool, on: other }) => [toolTitle(tool), `On ${other.displayName}`] as const,
    ),
    ...on.filter((t) => t.mark === 'refused').map((t) => [toolTitle(t), 'On this connection'] as const),
  ]);
  const [first] = refused;
  if (first) {
    const more = refused.size > 1 ? ` and ${refused.size - 1} more` : '';
    const why = `${first[1]}, after its supplier changed or added it. Ask why before you allow it.`;
    add('warn', 'refused', `Somebody refused ${first[0]}${more}`, why, 'tools');
  }
  const guessed = on.filter((t) => t.accessFrom === 'studio').length;
  if (guessed) {
    add(
      'warn',
      'guessed',
      `Confirm ${count(guessed, 'tool')}`,
      isInside(c) && !isInAgent365(c)
        ? 'Your gateway passes on names, not what each tool may change. The Studio judged by name.'
        : "The server doesn't say what they do. The Studio judged by name.",
      'tools',
    );
  }
  const open = unguarded(c);
  if (open.length) {
    const changing = open.filter((t) => t.access !== 'read').length;
    const strict = rules.approvedOnly && !c.demo;
    add(
      strict ? 'stop' : 'warn',
      'open-tools',
      `Copilot can reach ${count(open.length, 'unapproved tool')}`,
      `${isInAgent365(c) && methodOf(c) !== 'ready' ? 'You can block them in the admin center.' : own ? 'Take them off the list at your gateway.' : 'No gateway hides tools on this path.'}${changing ? ` ${changing} can change data.` : ''}${strict ? ' Your organization does not allow that.' : ''}`,
      'path',
    );
  }
  const views = passesViews(c) ? 0 : on.filter(needsView).length;
  if (views) {
    add(
      'warn',
      'views',
      `${count(views, 'tool needs', 'tools need')} an interactive view`,
      "This gateway passes on text only, so the view won't open. Switch them off.",
      'tools',
    );
  }
  const destructive = on.filter((t) => t.access === 'destructive');
  if (destructive.length) {
    const names = destructive.slice(0, 3).map(toolTitle);
    add(
      rules.noDestructive ? 'stop' : 'warn',
      'destructive',
      `${count(destructive.length, 'tool')} can delete or cancel`,
      rules.noDestructive ? 'Your organization does not allow these.' : names.join(', '),
      'tools',
    );
  }
  const held = c.tools.filter((t) => t.held).length;
  if (held && published) {
    add('warn', 'held', `${count(held, 'changed tool')} on hold`, 'Review what changed to use them again.', 'tools');
  } else if (held) {
    add('warn', 'held', `${count(held, 'tool')} changed after approval`, 'Copilot already sees the change.', 'tools');
  }

  const checked = published && c.gateway?.kind !== 'api-management' && c.protection.purview !== 'off';
  // On the other paths, the path itself is refused above.
  if (rules.purviewForConfidential && sensitive && published && !checked && !c.demo) {
    add(
      'stop',
      'purview',
      'Purview must check this connection',
      'Confidential data needs a check on each call. Use an Azure AI Gateway with the check switched on.',
      'tools',
    );
  } else if (checked) {
    add(
      'info',
      'purview',
      'Purview and Defender read each call',
      'They record what they find. Stopping a call takes a rule in Defender.',
      'tools',
    );
  } else if (isInAgent365(c)) {
    const ready = methodOf(c) === 'ready';
    add(
      'info',
      'purview',
      ready ? 'Purview records each call' : 'Defender reads each call, and Purview records it',
      ready
        ? "At Microsoft's gateway, with nothing to switch on. Microsoft doesn't say whether Defender reads them."
        : "At Microsoft's gateway, with nothing to switch on. Stopping a call takes a rule in Defender.",
      'path',
    );
  } else {
    add(
      'warn',
      'purview',
      'Nobody reads the single calls',
      isManaged(c.path)
        ? 'Purview records which tools Copilot used. The single calls of a connection that WIQD made leave no record.'
        : 'Purview records which tools Copilot used, but not each call.',
      published ? 'tools' : 'path',
    );
  }
  if (rules.requireLabel && !c.protection.label) {
    add('stop', 'label', 'No sensitivity label', 'Your organization asks for a label on every connection.', 'tools');
  }
  if (published && c.gateway && isSimple(c.gateway)) {
    add(
      'warn',
      'limit',
      'No limit for each person',
      "The Consumption tier of API Management can't count that. Its other tiers and an AI Gateway can.",
      'path',
    );
  } else if (published && c.protection.callsPerMinute === 0) {
    add(
      'warn',
      'limit',
      'No limit on requests',
      'A limit stops one person or a runaway task from overloading the system.',
      'tools',
    );
  }

  if (c.description.trim().length < 20) {
    add(
      'warn',
      'description',
      'Short description',
      'Copilot uses the description to decide when to use the connection.',
      'system',
    );
  }
  if (!c.business.dataClass) {
    add(
      'stop',
      'data',
      'Kind of data not chosen',
      'Say how sensitive its data is. The rules and the reviewer depend on it.',
      'system',
    );
  }
  if (!c.business.owner) add('stop', 'owner', 'No owner', 'Name the person who answers for this connection.', 'review');
  if (c.business.purpose.trim().length < 10) {
    add(
      'stop',
      'purpose',
      'No business purpose',
      'Say in a sentence why people need it. Reviewers read this first.',
      'system',
    );
  }

  return checks.sort(worstFirst);
}

const ORDER = { stop: 0, warn: 1, info: 2, ok: 3 };
const worstFirst = (a: Check, b: Check) => ORDER[a.level] - ORDER[b.level];

export const canSubmit = (checks: Check[]) => !checks.some((c) => c.level === 'stop');

/** Whether people may approve their own connection. Always for a demo, because nothing in it is real. */
export const selfApproval = (c: Pick<ConnectionInput, 'demo'>, rules: Rules) =>
  !rules.separateApprover || c.demo !== '';

/** Checks a plugin before WIQD packages it. */
export function checkPlugin(plugin: PluginInput, connections: Connection[]): Check[] {
  const checks: Check[] = [];
  const add = (level: Check['level'], id: string, title: string, detail = '') =>
    checks.push({ id, level, title, detail });
  if (!plugin.skills.length && !plugin.connections.length) {
    add('stop', 'empty', 'Nothing in this plugin', 'Add a skill or a connection.');
  }
  for (const c of connections) {
    const status = approvalStatus(c);
    if (c.state === 'retired' || c.state === 'paused') {
      add('stop', `connection-${c.id}`, `${c.displayName} is ${c.state}`, 'Remove it or bring it back first.');
    } else if (status !== 'valid') {
      const why = {
        none: 'It has not been approved yet.',
        changed: 'It changed after approval.',
        expired: 'Its approval has expired.',
      };
      add('stop', `connection-${c.id}`, `${c.displayName} needs approval`, why[status]);
    } else if (!endpointOf(c)) {
      add('stop', `connection-${c.id}`, `${c.displayName} is not published`, 'Publish it, so it has an address.');
    } else {
      add('ok', `connection-${c.id}`, `${c.displayName} is approved`, PATH_FACTS[c.path].title);
      const lost = c.tools.filter((t) => t.held || (t.mark === 'refused' && !t.enabled));
      if (lost.length && plugin.skills.length) {
        add(
          'warn',
          `lost-${c.id}`,
          `${c.displayName} lost ${count(lost.length, 'tool')}`,
          `${lost.map(toolTitle).join(', ')}. Check that no skill relies on ${lost.length > 1 ? 'them' : 'it'}.`,
        );
      }
      if (endsSoon(c)) {
        const day = c.reference?.until.slice(0, 10) ?? '';
        add(
          'warn',
          `sign-in-${c.id}`,
          `Sign-in to ${c.displayName} ends on ${day}`,
          isMade(c)
            ? 'Renew it on the connection, then deploy the plugin again.'
            : 'Deploy the plugin again to renew it.',
        );
      }
    }
  }
  const missing = plugin.connections.length - connections.length;
  if (missing > 0) add('stop', 'missing', 'A connection no longer exists', 'Remove it from the plugin.');

  const narrow = connections.filter((c) => onlyCowork(c));
  if (narrow[0]) {
    const more = narrow.length > 1 ? ` and ${narrow.length - 1} more` : '';
    add('info', 'parts', `For Cowork: ${narrow[0].displayName}${more}`, onlyCowork(narrow[0]));
  } else {
    add('ok', 'parts', `For ${ALL_PARTS}`, 'Try it in each part that your people use. Autopilot is a preview.');
  }

  const names = plugin.skills.map((s) => s.name);
  const repeated = names.find((n, i) => names.indexOf(n) !== i);
  if (repeated) add('stop', 'skill-names', `Two skills are called ${repeated}`, 'Give each skill its own name.');
  for (const skill of plugin.skills) {
    const wordCount = skill.body.split(/\s+/).filter(Boolean).length;
    if (wordCount > 3500)
      add('warn', `skill-${skill.name}`, `${skill.name} is long`, `${wordCount} words. Aim for under 2,000.`);
    if (!/\buse (this )?(skill )?(when|for|to)\b/i.test(skill.description)) {
      add(
        'warn',
        `skill-${skill.name}-when`,
        `Say when to use ${skill.name}`,
        'Start the description with "Use when the user asks to".',
      );
    }
  }
  if (plugin.skills.length && !checks.some((c) => c.id.startsWith('skill-'))) {
    add('ok', 'skills', `${count(plugin.skills.length, 'skill')} ready`);
  }
  if (connections.some((c) => changesData(c.tools)) && !plugin.skills.length) {
    add(
      'warn',
      'no-skill',
      'No skill guides the changes',
      'Add a skill that tells Copilot to confirm before it changes data.',
    );
  }

  const { name, website, privacy, terms } = plugin.publisher;
  if (!name || !website || !privacy || !terms) {
    add(
      'stop',
      'publisher',
      'Publisher details missing',
      'Microsoft 365 needs a name, website, privacy and terms address.',
    );
  } else {
    add('ok', 'publisher', `Published by ${name}`);
  }
  return checks.sort(worstFirst);
}

/** True when a plugin has reached people and its contents have moved on since. */
export const needsUpdate = (plugin: Plugin) => plugin.state === 'deployed' && plugin.version !== plugin.deployedVersion;
