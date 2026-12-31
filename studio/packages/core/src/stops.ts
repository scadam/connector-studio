import { gatewayName } from './facts.ts';
import { identityOf } from './identity.ts';
import {
  type Connection,
  isBuilt,
  isInAgent365,
  isInside,
  isOwnGateway,
  isPublished,
  isSimple,
  methodOf,
} from './model.ts';
import { type StopId, STOPS } from './proofs.ts';
import type { PointId } from './route.ts';
import { nameParts } from './words.ts';

/*
 * The route of a question, told for one connection. Every stop has a number, a title and a sentence that needs no
 * knowledge of networks. Its technical details are at one or two of the points where somebody writes down a request.
 */

type Subject = Pick<Connection, 'path' | 'displayName' | 'signIn' | 'system' | 'gateway' | 'protection'>;

/** On the way straight to a system, nobody stands in between. */
export const stopsOf = (c: Pick<Connection, 'path'>): StopId[] =>
  STOPS.filter((s) => s !== 'gateway' || c.path !== 'direct');

/** Where the requests of each stop are written down. */
export const POINTS_AT: Record<StopId, PointId[]> = {
  question: [],
  copilot: [],
  call: ['in'],
  gateway: ['entry', 'before', 'after'],
  system: ['system'],
  answer: ['out'],
};

/** Who stands between Copilot and the system, and what they do with a call. */
function between(c: Subject): { title: string; text: string } {
  if (isInAgent365(c)) {
    const ready = methodOf(c) === 'ready';
    const runs = isBuilt(c) ? ' It runs the server too, and uses the systems that it was built from.' : '';
    return {
      title: 'The Agent 365 Gateway checks it',
      text: `It checks who asks, and whether an administrator blocked the system. ${ready ? '' : 'Defender reads what is sent and what comes back. '}Purview gets a record.${runs}`,
    };
  }
  if (c.path === 'extended') {
    return {
      title: 'It starts inside your network',
      text: "You lent Microsoft a small part of your network, and Cowork's environment has an address there. That is subnet delegation. So the call never touches the internet.",
    };
  }
  if (c.path === 'managed') {
    return {
      title: 'Microsoft passes it on',
      text: "Microsoft's connector service signs in for the person and calls the system. It keeps no record of single calls that you could read.",
    };
  }
  if (!isPublished(c)) {
    return {
      title: `${gatewayName(c.gateway)} decides`,
      text: `Your gateway decides by its own rules. Its log has the call. Neither Microsoft nor this Studio can look inside.`,
    };
  }
  const { purview } = c.protection;
  const checked = c.gateway?.kind === 'ai-gateway' && purview !== 'off';
  const reads = {
    both: 'what is sent and what comes back',
    arguments: 'what is sent',
    results: 'what comes back',
    off: '',
  }[purview];
  return {
    title: 'Your gateway checks it',
    text: `It checks who asks${c.gateway && isSimple(c.gateway) ? ' and whether the tool is approved' : ', whether the tool is approved, and how often they call'}. ${checked ? `Then Purview and Defender read ${reads}.` : 'Nobody at Microsoft reads the call.'}`,
  };
}

/** What a stop is called on the route of a connection, and what happens there. */
export function tellStop(stop: StopId, c: Subject, person = ''): { title: string; text: string } {
  const system = nameParts(c.displayName).system || 'The system';
  switch (stop) {
    case 'question':
      return {
        title: 'Somebody asks',
        text: 'Everything that follows happens in the name of this person, and with their rights. Purview and Copilot look at the question first. What they stop here never reaches a system.',
      };
    case 'copilot':
      return {
        title: 'Copilot chooses',
        text: 'Copilot reads what the tools of all plugins say about themselves, and takes those that fit.',
      };
    case 'call': {
      const to =
        c.path === 'direct'
          ? `straight to ${system}, over the internet`
          : isOwnGateway(c.path)
            ? 'to your gateway'
            : c.path === 'extended' && !isInAgent365(c)
              ? "to Cowork's environment, which is part of your network"
              : isInAgent365(c)
                ? 'to the Microsoft Agent 365 Gateway'
                : "to Microsoft's connector service";
      return {
        title: 'The call goes out',
        text: `Copilot fills in what the tool asks for: from the question, the conversation, and what this person may see in Microsoft 365. Everything else stays there. The call goes ${to}. Before a tool changes something, Copilot asks the person.`,
      };
    }
    case 'gateway':
      return between(c);
    case 'system': {
      const sees = {
        person: `It sees ${person || 'the person who asks'}, and applies the same rights as always.`,
        shared: 'It sees one account for everybody, and not the person.',
        nobody: 'Nobody signs in, so it is not told who asks.',
      }[identityOf(c).who];
      const from =
        c.path === 'extended'
          ? 'The call comes from a private address in your network.'
          : isInside(c)
            ? 'The call comes from your gateway, inside your network.'
            : isOwnGateway(c.path)
              ? 'The call comes from your gateway.'
              : 'The call comes from an address of Microsoft.';
      return { title: `${system} answers`, text: `${sees} ${from}` };
    }
    case 'answer':
      return {
        title: 'Copilot answers',
        text: 'Copilot checks what came back, writes the answer and gives it the label of its sources. Purview keeps both, for as long as you decide.',
      };
  }
}
