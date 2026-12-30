import { unfitFor } from './apim.ts';
import { gatewayKind, METHOD_FACTS, PATH_FACTS, registrationOf } from './facts.ts';
import {
  type ConnectionInput,
  type GatewayTarget,
  isAgent365,
  isBuilt,
  isClassic,
  isSimple,
  methodOf,
  type PathId,
  PATHS,
  type Rules,
} from './model.ts';
import { changesData, passesViews } from './tools.ts';
import { registersApps } from './visit.ts';

export interface PathAdvice {
  path: PathId;
  fit: 'best' | 'good' | 'possible' | 'no';
  /** Why this path suits the system, or why it can't be used. */
  reasons: string[];
  cautions: string[];
}

type Subject = Pick<ConnectionInput, 'system' | 'signIn' | 'tools' | 'business'> &
  Partial<Pick<ConnectionInput, 'demo' | 'gateway'>>;
interface Verdict {
  score: number;
  reasons: string[];
  cautions: string[];
}

/**
 * Ranks the paths for one system. Rules are explicit, so the advice can always be explained. Whether the customer's
 * Azure gateways are registered in Agent 365 decides between two of them. Null means that nobody knows. `older` is one
 * that Agent 365 can't take in: API Management in one of its first tiers.
 */
export function recommendPaths(
  subject: Subject,
  rules: Rules,
  registered: boolean | null = null,
  older: GatewayTarget | null = null,
): PathAdvice[] {
  const { system, signIn, business, gateway = null } = subject;
  const changes = changesData(subject.tools) || subject.tools.some((t) => t.enabled && t.access !== 'read');
  const sensitive = business.dataClass === 'confidential' || business.dataClass === 'highly-confidential';
  const inside = system.reachable === 'private';
  const known = isAgent365(system.url);

  /** What a path has to be able to do. The rules protect real records, and a demo has none. */
  const lacks = (can: { block: boolean; check: boolean; hide: boolean }): string => {
    if (subject.demo) return '';
    if (rules.gatewayForChanges && changes && !can.block) return NEEDS_GATEWAY;
    if (rules.purviewForConfidential && sensitive && !can.check) return NEEDS_CHECKS;
    if (rules.approvedOnly && subject.tools.some((t) => !t.enabled) && !can.hide) return NEEDS_HIDING;
    return '';
  };

  /** The gateway that a path would use. What was chosen on another path only counts where this one can have it. */
  const gatewayOn = (path: 'gateway' | 'registered'): GatewayTarget | null => {
    if (path === 'registered') return registrationOf(gateway).registers ? gateway : null;
    if (!registered || gateway?.kind === 'other' || (gateway && isClassic(gateway))) return gateway;
    return older ?? { kind: 'other', product: 'another' };
  };

  const own = (path: 'gateway' | 'registered'): Verdict => {
    if (known) return no("Its address belongs to Microsoft's gateway already.");
    const its = gatewayOn(path);
    const kind = gatewayKind(its);
    const other = its?.kind === 'other';
    const ai = kind === 'ai-gateway';
    const missing = lacks({ block: true, check: ai, hide: !other });
    if (other && missing) return no(missing);
    const unfit = its ? unfitFor(its, subject) : '';
    if (unfit) return no(unfit);
    if (other && system.kind === 'openapi') {
      return no('Have your gateway offer this REST API as an MCP server, then enter that address here.');
    }
    // It keeps settings for such a sign-in, but refuses to work with them. That was measured on 28 December 2026.
    if (!other && registersApps(signIn)) {
      return no("Each person has to sign in at the supplier, and an Azure gateway can't pass that on yet.");
    }
    if (inside && ai && rules.releasedOnly) {
      return no(
        "Your organization allows released features only, and the gateway's way into your network is a preview.",
      );
    }
    const reasons: string[] = [];
    const cautions: string[] = [];
    let score = 5;
    if (inside) {
      score = 9;
      reasons.push('Your gateway reaches the system through your own network, so the system needs no public address.');
      if (ai) cautions.push("The gateway's way into your network is a preview, so it has no service level agreement.");
      cautions.push('Your network team must let the gateway reach the system and find its name.');
    }
    if (other) {
      reasons.push('Your gateway decides what gets through. This Studio puts its address into the plugin.');
      cautions.push('This Studio can neither set up this gateway nor read its log.');
    } else {
      if (system.kind === 'openapi') {
        score = Math.max(score, 8);
        reasons.push('Your gateway turns the REST operations you choose into tools, with no server to build.');
      }
      if (signIn.kind === 'entra') {
        score = Math.max(score, 8);
        reasons.push(
          'Your gateway checks each call first and can stop it. The system still sees the person who asked.',
        );
      }
      if (signIn.kind === 'api-key') {
        score = Math.max(score, 7);
        reasons.push('The key stays in the gateway. People and Copilot never see it.');
        cautions.push('The system sees one shared account, not the person who asked.');
      }
      if (signIn.kind === 'oauth' && !inside) {
        score = 4;
        cautions.push('The gateway signs in as your app, for everyone. The supplier has to allow that.');
      }
      if (signIn.kind === 'none' && !inside) score = 4;
      if ((changes || sensitive) && !inside) score += 2;
      reasons.push(
        ai
          ? 'Only approved tools are published, calls are limited per person, and Purview can check each one.'
          : its && isSimple(its)
            ? 'Only approved tools get through, and only for the people you choose.'
            : 'Only approved tools get through, for the people you choose, and calls are limited per person.',
      );
    }
    if (path === 'gateway') {
      cautions.push("Agent 365 doesn't know this gateway, so nobody can block its tools in the admin center.");
      if (registered) {
        score -= 4;
        reasons.unshift(
          other
            ? 'For a gateway of another vendor. Your Azure gateways are registered in Agent 365 already.'
            : "For API Management in a tier that Agent 365 doesn't take in.",
        );
      }
    } else if (registered === false && !other) {
      score -= 1;
      cautions.unshift('A Global Administrator has to register your gateway in Agent 365 first.');
    }
    return { score, reasons, cautions };
  };

  const judge: Record<PathId, () => Verdict> = {
    direct: () => {
      const reasons: string[] = [];
      const cautions: string[] = [];
      if (known) return no("Its address belongs to Microsoft's gateway already.");
      if (inside)
        return no('Nothing stands in between here, so Copilot only reaches servers that are on the internet.');
      if (system.kind === 'openapi')
        return no(
          'Copilot needs an MCP server. A gateway, yours or that of Microsoft, turns this REST API into tools.',
        );
      if (signIn.kind === 'api-key')
        return no("This Studio doesn't put API keys into plugins. Your gateway can keep the key.");
      const missing = lacks({ block: false, check: false, hide: false });
      if (missing) return no(missing);
      let score = 3;
      if (signIn.kind === 'none' && !changes && !sensitive) {
        score = 6;
        reasons.push('Public, read-only information has little to protect, so the shortest path is enough.');
      } else if (signIn.kind === 'oauth' || signIn.kind === 'oauth-dynamic') {
        score = 5;
        reasons.push("People sign in to the supplier directly, so the supplier's own permissions apply.");
      } else {
        reasons.push('Nothing to run in Azure.');
      }
      cautions.push('Purview records who used which tool, but not each call. Nothing can stop a single call.');
      cautions.push('If the supplier adds a tool, Copilot can use it right away.');
      return { score, reasons, cautions };
    },
    gateway: () => own('gateway'),
    registered: () => own('registered'),
    managed: () => {
      const { status } = METHOD_FACTS[methodOf(subject)];
      if (rules.releasedOnly && status !== 'released') {
        return no('Your organization allows released features only, and this is a preview.');
      }
      if (inside) return no(`It needs a public address here. Choose “${PATH_FACTS.extended.title}”.`);
      return microsoft(PATH_FACTS.managed.warning);
    },
    extended: () => {
      if (system.reachable === 'internet') return no('This system is on the internet, so it needs no private network.');
      if (!inside && !known) return no('This system is on the internet, so it needs no private network.');
      if (known && methodOf(subject) === 'ready') return no('Microsoft runs this connector on the internet.');
      if (rules.releasedOnly) return no('Your organization allows released features only, and this is a preview.');
      const verdict = microsoft(PATH_FACTS.extended.warning);
      // Only the people who registered it know where it is.
      return known && verdict.score > 0
        ? { ...verdict, score: 7, reasons: ['Choose this if the system is in your own network.', ...verdict.reasons] }
        : verdict;
    },
  };

  /** Through Microsoft's own gateway. What that can do for a system depends on how the system got there. */
  const microsoft = (warning: string): Verdict => {
    const method = methodOf(subject);
    if (known) {
      const missing = lacks({
        block: method !== 'ready',
        check: false,
        hide: isBuilt({ ...subject, path: 'managed' }),
      });
      if (missing) return no(missing);
      const why = {
        connected: '',
        registered: 'An administrator approved it in Agent 365. Purview records each call, and Defender can check it.',
        composed: 'It has only the tools that you chose. Purview records each call, and Defender can check it.',
        ready: 'Microsoft runs it already, so there is nothing to build. Purview records each call.',
      }[method];
      const unlisted = "Microsoft doesn't list Copilot as a program that may use it yet. In Cowork it worked.";
      const cautions = method === 'registered' ? [unlisted, warning] : [METHOD_FACTS[method].warning];
      return { score: 8, reasons: [why], cautions };
    }
    const api = system.kind === 'openapi';
    const missing = lacks({ block: false, check: false, hide: api });
    if (missing) return no(missing);
    if (api && signIn.keys.some((k) => k.asks.length > 1)) {
      return no('Microsoft takes one key, and this REST API wants a user name and a password. Your own gateway can.');
    }
    if (api && signIn.keys.length > 1) return no('Microsoft takes one key, and this REST API wants several.');
    const reasons = inside
      ? [
          "Calls start inside your network, because Microsoft's environment is joined to it. Nothing faces the internet.",
        ]
      : signIn.kind === 'oauth' || signIn.kind === 'oauth-dynamic'
        ? ['Each person connects their own supplier account once, and Microsoft keeps it for them.']
        : api
          ? ['Microsoft turns the operations you choose into tools, so there is no gateway to look after.']
          : ['Microsoft runs the connection, so there is no gateway to look after.'];
    return {
      score: inside ? 6 : signIn.kind === 'oauth' || signIn.kind === 'oauth-dynamic' ? 4 : 2,
      reasons,
      cautions: [
        api
          ? 'WIQD connects it without asking an administrator, and no single call is recorded.'
          : 'WIQD connects it without asking an administrator. Register it in Agent 365 to have it approved and recorded.',
        ...(api ? ['A REST API in a plugin is a developer preview.'] : []),
        warning,
      ],
    };
  };

  const judged = PATHS.map((path) => ({ path, ...judge[path]() }));
  if (subject.tools.some((t) => t.view === 'opens')) {
    for (const j of judged.filter((x) => x.score >= 0)) {
      if (j.path === 'direct') j.reasons.unshift('Its interactive views open in Cowork on this path.');
      else if (!passesViews({ path: j.path, gateway, system })) {
        j.cautions.unshift("Its interactive views won't open here. Copilot gets text instead.");
      }
    }
  }
  const top = Math.max(...judged.map((j) => j.score));
  return judged
    .sort((a, b) => b.score - a.score)
    .map(({ path, score, reasons, cautions }) => ({
      path,
      fit: score < 0 ? 'no' : score === top ? 'best' : score >= top - 3 ? 'good' : 'possible',
      reasons,
      cautions,
    }));
}

const NEEDS_GATEWAY =
  'Your organization wants a gateway for tools that change data, so that a single tool can be blocked.';
const NEEDS_CHECKS =
  'Your organization has Purview check every call that carries confidential data. Only an Azure AI Gateway makes that possible.';
const NEEDS_HIDING =
  'Your organization wants only approved tools within reach. Here Copilot could reach the others too, because only your Azure gateway can hide them.';
const no = (reason: string): Verdict => ({ score: -1, reasons: [reason], cautions: [] });

export const pathTitle = (path: PathId) => PATH_FACTS[path].title;
