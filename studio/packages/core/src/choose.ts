import { type ControlId, type Controls, controlsOn, type Goal, type Has } from './controls.ts';
import { METHOD_FACTS, type Option, OPTIONS } from './facts.ts';

/*
 * Finds the best way to connect a system for somebody who says what matters to them. The answers come from the same
 * table as everything else, so a wish is never more than one of its questions, or a fact about the option.
 */

export interface Wish {
  id: string;
  /** What it is about: what somebody has already, or one of the three goals. */
  about: Goal | 'fit';
  title: string;
  /** What the option lacks when it doesn't fit, in a few words. */
  lacks: string;
  /** What is true when it fits in part, if there is more to say than that. */
  partly?: string;
  /** The question about the paths that answers it. */
  control?: ControlId;
  /** Otherwise how well each option fits, by its ID. Whatever isn't listed doesn't. */
  fits?: Partial<Record<string, Has>>;
}

const RUNS_AT_MICROSOFT = ['connected-mcp', 'connected-api', 'registered-mcp', 'composed', 'ready'];
const all = (ids: string[], has: Has = 'yes') => Object.fromEntries(ids.map((id) => [id, has]));
/** What Microsoft released. An option that needs a preview somewhere doesn't count. */
const RELEASED = OPTIONS.filter(({ path, method }) =>
  method ? path === 'managed' && METHOD_FACTS[method].status === 'released' : path === 'direct' || path === 'gateway',
).map((o) => o.id);

export const WISHES: Wish[] = [
  {
    id: 'api',
    about: 'fit',
    title: 'The system only has a REST API',
    lacks: 'Needs an MCP server',
    fits: {
      ...all(['own-azure', 'own-other', 'registered-azure', 'registered-other', 'connected-api', 'composed']),
      ready: 'partly',
      'private-connected': 'yes',
    },
  },
  {
    id: 'product',
    about: 'fit',
    title: 'It is a well-known product',
    lacks: 'Nothing is ready to use',
    fits: { ready: 'yes', composed: 'yes', direct: 'partly', 'connected-mcp': 'partly', 'connected-api': 'partly' },
  },
  {
    id: 'nothing',
    about: 'fit',
    title: 'We don’t want to run anything',
    lacks: 'You run a part of it',
    fits: { direct: 'yes', ...all(RUNS_AT_MICROSOFT), 'registered-mcp': 'partly' },
  },
  {
    id: 'gateway',
    about: 'fit',
    title: 'We use a gateway of another vendor',
    lacks: 'Goes past your gateway',
    fits: all(['own-other', 'registered-other']),
  },
  {
    id: 'released',
    about: 'fit',
    title: 'Nothing that is a preview',
    lacks: 'Is a preview',
    fits: all(RELEASED),
  },
  {
    id: 'everywhere',
    about: 'fit',
    title: 'It has to work in all of Copilot',
    lacks: 'Made for Cowork',
    fits: {
      ...all(['direct', 'own-azure', 'own-other', 'registered-azure', 'registered-other', 'connected-mcp']),
      ...all(['registered-mcp', 'composed', 'ready'], 'partly'),
    },
  },
  {
    id: 'record',
    about: 'observe',
    title: 'Purview records each call',
    lacks: 'No record of each call',
    control: 'calls',
  },
  {
    id: 'hunting',
    about: 'observe',
    title: 'Security can search the calls',
    lacks: 'Not in Defender’s search',
    control: 'hunting',
  },
  {
    id: 'checked',
    about: 'secure',
    title: 'Defender checks each call',
    lacks: 'Defender doesn’t read it',
    control: 'threats',
  },
  {
    id: 'person',
    about: 'secure',
    title: 'The system knows who asks',
    lacks: 'May not know who asks',
    control: 'person',
  },
  {
    id: 'private',
    about: 'secure',
    title: 'Nothing faces the internet',
    lacks: 'Faces the internet',
    partly: 'A gateway hides the system, but not itself',
    fits: {
      ...all(['private-connected', 'private-registered']),
      ...all(['own-azure', 'own-other', 'registered-azure', 'registered-other'], 'partly'),
    },
  },
  { id: 'limit', about: 'secure', title: 'We limit the number of calls', lacks: 'No limit on calls', control: 'limit' },
  {
    id: 'approved',
    about: 'govern',
    title: 'An administrator approves it first',
    lacks: 'Nobody is asked',
    control: 'approval',
  },
  {
    id: 'single',
    about: 'govern',
    title: 'We can switch off a single tool',
    lacks: 'All tools or none',
    control: 'tool',
  },
  {
    id: 'list',
    about: 'govern',
    title: 'It is in one list with the others',
    lacks: 'In no list',
    control: 'inventory',
  },
];

/** How well an option fits a wish. A question that the option gives nothing to do counts as a yes. */
export function fitOf(wish: Wish, option: Option, controls: Controls = answersOf(option)): 'yes' | 'partly' | 'no' {
  const has = wish.control ? controls[wish.control].has : (wish.fits?.[option.id] ?? 'no');
  return has === 'yes' || has === 'moot' ? 'yes' : has === 'partly' ? 'partly' : 'no';
}

/** The same in words. */
export const sayFit = (wish: Wish, fit: 'yes' | 'partly' | 'no'): string =>
  fit === 'yes' ? wish.title : fit === 'no' ? wish.lacks : (wish.partly ?? `${wish.title}, in part`);

export const answersOf = (o: Option): Controls => controlsOn(o.path, o.kind, o.method, o.api);

/** The parts of Copilot in which an option works, as far as Microsoft says. */
export function worksIn(option: Option): string {
  const fit = fitOf(
    WISHES.find((w) => w.id === 'everywhere')!,
    option,
  );
  return fit === 'yes'
    ? 'Every part of Copilot: Chat, Cowork, Autopilot and Code.'
    : fit === 'partly'
      ? "Copilot Cowork. Microsoft doesn't say yet whether the other parts can use it."
      : 'Only Copilot Cowork.';
}

export interface Ranked {
  option: Option;
  /** The wishes in their order, and how well the option fits each one. */
  fits: { wish: Wish; fit: 'yes' | 'partly' | 'no' }[];
  score: number;
  /** Whether it fits every wish at least in part. */
  possible: boolean;
}

/**
 * Every option, the best one first. A wish that is missing weighs more than two that fit in part, and between equals the
 * simpler option wins, because the list starts with the simplest.
 */
export function rankOptions(ids: readonly string[]): Ranked[] {
  const wishes = WISHES.filter((w) => ids.includes(w.id));
  // The list starts with the simplest, and sorting leaves equals in their order.
  return OPTIONS.map((option) => {
    const controls = answersOf(option);
    const fits = wishes.map((wish) => ({ wish, fit: fitOf(wish, option, controls) }));
    const points = fits.reduce((sum, { fit }) => sum + { yes: 1, partly: 0.4, no: -0.5 }[fit], 0);
    return {
      option,
      fits,
      score: wishes.length ? points / wishes.length : 0,
      possible: fits.every((f) => f.fit !== 'no'),
    };
  }).sort((a, b) => Number(b.possible) - Number(a.possible) || b.score - a.score);
}
