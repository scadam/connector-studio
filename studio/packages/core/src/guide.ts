import { type Option, type Source, SOURCES } from './facts.ts';
import type { PathId, SignInKind } from './model.ts';

/*
 * What the Guide explains besides the options themselves: how a system finds out who asks, and where data goes. Both
 * are the first questions of a security team, and both have an effect on every route.
 */

/** Where a supplier sends people back to after they signed in. An app that somebody registers there needs it. */
export const RETURN_ADDRESS = 'https://teams.microsoft.com/api/platform/v1.0/oAuthRedirect';

export type SignInWayId = Exclude<SignInKind, 'unknown'>;

export interface SignInWay {
  id: SignInWayId;
  name: string;
  /** For whom the system takes the caller. */
  short: string;
  line: string;
  /** What somebody has to do before the first person can connect. */
  setup: string;
  /** What each person does. */
  people: string;
  /** Who the system sees. */
  sees: string;
  /** What administrators can decide and look up. */
  control: string;
  /** What to know before choosing it. */
  watch: string;
  source: Source;
}

/** The ways to sign in, from the best to the least. */
export const SIGN_IN_WAYS: SignInWay[] = [
  {
    id: 'entra',
    name: 'Microsoft Entra ID',
    short: 'The person, by the work account',
    line: 'The system trusts the same sign-in as Microsoft 365, so people use the account that they have already.',
    setup:
      'The system has an app in Entra with a permission of its own. A second app, the client, may ask for it. You set that up once. Entra has no dynamic registration.',
    people: 'Press Connect once. Mostly there is nothing to type.',
    sees: 'The person, with their own permissions and groups.',
    control:
      'Everything that Entra has: Conditional Access, sign-in logs, access reviews, and one consent for the whole organization.',
    watch: 'The system has to check each token itself: that it was made for this system, and by your tenant.',
    source: SOURCES.pluginSignIn,
  },
  {
    id: 'oauth',
    name: 'OAuth, with an app that you register',
    short: 'The person, by an account at the supplier',
    line: 'The supplier has a sign-in of its own. You register Copilot there as an app, once.',
    setup:
      'Somebody with rights at the supplier creates an app and enters the return address. The Studio takes its ID and its secret, and puts them where only Microsoft can use them.',
    people: 'Connect once, with their account at the supplier.',
    sees: 'The person, with their own permissions there.',
    control:
      "The supplier's administrator sees this one app, decides what it may do, and can switch it off. Conditional Access applies if the supplier lets people sign in through Entra.",
    watch: 'Secrets end. Write down the date, because after that nobody can connect anymore.',
    source: SOURCES.pluginSignIn,
  },
  {
    id: 'oauth-dynamic',
    name: 'OAuth, with dynamic client registration',
    short: 'The person, by an account at the supplier',
    line: 'Copilot introduces itself to the supplier, and gets an ID and a secret right away. Nobody registers an app by hand.',
    setup:
      'Nothing on your side, if the server can do it. It has to say where people sign in, that sign-in has to offer registration, and it has to hand out a secret.',
    people: 'Connect once, with their account at the supplier.',
    sees: 'The person, with their own permissions there.',
    control:
      'Less than with an app of your own. The app registers itself, so nobody approved it at the supplier before, and nobody can allow only this one. Whoever runs the server can switch the registration off for everybody.',
    watch: 'It never works with Microsoft Entra ID, which has no address for it. Then take an app that you register.',
    source: SOURCES.dynamicRegistration,
  },
  {
    id: 'api-key',
    name: 'API key',
    short: 'Whoever the key belongs to',
    line: 'One secret opens the system. Whoever holds it gets in, and it says nothing about the person.',
    setup:
      'Create a key at the supplier that can do as little as possible. It goes into your gateway or into Microsoft’s own store, and never into the plugin.',
    people: 'Nothing, if your gateway adds the key. With a connector of Power Platform, each person enters one once.',
    sees: 'Always the same account, whoever asks.',
    control: "Your gateway's log has the person, and the system has only the key. To take it back, replace the key.",
    watch: 'Everybody gets the rights of the key. So it suits data that all of them may see anyway.',
    source: SOURCES.pluginSignIn,
  },
  {
    id: 'none',
    name: 'No sign-in',
    short: 'Nobody',
    line: 'The system answers anybody who asks.',
    setup: 'Nothing.',
    people: 'Nothing.',
    sees: 'Only the address that a call comes from.',
    control: 'Let in only the addresses that Microsoft publishes for Copilot, or put a gateway in front.',
    watch: 'Only for information that is public anyway.',
    source: SOURCES.pluginSignIn,
  },
];

export const signInWay = (id: SignInWayId): SignInWay => SIGN_IN_WAYS.find((w) => w.id === id)!;

/** What a server tells about its sign-in, as a list of questions that decide which way works. */
export function signInFacts(found: {
  kind: SignInKind;
  issuer: string;
  authorizationEndpoint: string;
  registrationEndpoint: string;
}): { question: string; yes: boolean; means: string }[] {
  const { kind, issuer, authorizationEndpoint, registrationEndpoint } = found;
  if (kind === 'none' || kind === 'unknown') return [];
  const entra = kind === 'entra' || /login\.microsoftonline\.com|sts\.windows\.net/.test(issuer);
  return [
    {
      question: 'Does it say where people sign in?',
      yes: Boolean(authorizationEndpoint || issuer),
      means:
        authorizationEndpoint || issuer
          ? 'So the Studio fills in the addresses for you.'
          : 'Ask the supplier for the addresses.',
    },
    {
      question: 'Is that Microsoft Entra ID?',
      yes: entra,
      means: entra
        ? 'People use their work account, and your rules for sign-ins apply.'
        : 'It has accounts of its own.',
    },
    {
      question: 'Can an app register itself?',
      yes: Boolean(registrationEndpoint),
      means: registrationEndpoint
        ? 'That is dynamic client registration.'
        : entra
          ? 'Entra never offers that. The Studio uses an app that exists already.'
          : 'Somebody creates an app at the supplier, once.',
    },
    ...(registrationEndpoint && !entra
      ? [
          {
            question: 'Does that app get a secret?',
            yes: kind === 'oauth-dynamic',
            means:
              kind === 'oauth-dynamic'
                ? 'So Copilot can register itself, and nobody has to create an app.'
                : 'Copilot needs one. Ask the supplier for an app of your own, or for a key.',
          },
        ]
      : []),
  ];
}

/** Where a system gets its calls from on each path, and whom it can let in. */
export const CALLS_FROM: Record<PathId, string> = {
  direct: 'Addresses that Microsoft publishes. Let in only those, on top of the sign-in.',
  gateway: 'Your gateway. The system lets in only that, and the gateway lets in only Copilot.',
  registered: 'Your gateway, the same way.',
  managed: 'Microsoft. For a connection that WIQD made, it is the address range of Cowork.',
  extended: 'A private address in your own network. Nothing has to be let in from outside.',
};

/** The same for one option. */
export const callsFrom = ({ path, method }: Pick<Option, 'path' | 'method'>): string =>
  path === 'registered'
    ? CALLS_FROM.gateway
    : path !== 'managed'
      ? CALLS_FROM[path]
      : method === 'connected'
        ? 'The address range of Cowork, which Microsoft publishes. Let in only that, on top of the sign-in.'
        : method === 'ready'
          ? 'Microsoft calls the supplier over the internet.'
          : 'The Agent 365 Gateway calls the system over the internet.';

export interface DataStop {
  id: string;
  who: string;
  gets: string;
  keeps: string;
  decide: string;
  source?: Source;
}

/** Where data goes when somebody asks a question, and what stays there. */
export const DATA_STOPS: DataStop[] = [
  {
    id: 'copilot',
    who: 'Copilot',
    gets: 'The question, the conversation, and what this person may see in Microsoft 365.',
    keeps:
      'The question and the answer, encrypted, with your other data in Microsoft 365. Neither one trains AI models.',
    decide: 'You set how long they are kept. People can delete their own history.',
    source: SOURCES.privacy,
  },
  {
    id: 'gateway',
    who: 'The gateway',
    gets: 'The call, the answer, and who asks.',
    keeps:
      'At the Agent 365 Gateway and at an Azure AI Gateway: who, which tool, when and the result. Never what was sent or answered.',
    decide: 'Your own gateway writes into your own log. One of another vendor may keep more, so look at its settings.',
    source: SOURCES.byo,
  },
  {
    id: 'checks',
    who: 'Defender and Purview',
    gets: 'What is sent and what comes back, on the routes where they read calls.',
    keeps: 'That they looked, what they decided, and an alert if there was something.',
    decide: 'You decide in Defender whether they stop a call or only record it.',
    source: SOURCES.defenderRules,
  },
  {
    id: 'system',
    who: 'The system',
    gets: 'What the tool asks for. Copilot fills it in from the question, the conversation, and what this person may see.',
    keeps:
      'Whatever its owner writes down. At a supplier, its own contract decides that, and not the one with Microsoft.',
    decide: 'Ask where the data is, how long it stays, and whether it trains AI models there.',
    source: SOURCES.privacy,
  },
  {
    id: 'studio',
    who: 'This Studio',
    gets: 'Your settings, and the questions that you ask here.',
    keeps:
      'Connections, plugins and decisions, in your own Azure. Questions and answers stay in the browser until you close it.',
    decide: 'It is all in one resource group. Setup takes it back, too.',
  },
];

/** What to do about data, before anybody asks the first question. */
export const PRIVACY_STEPS: { title: string; text: string; proof?: string }[] = [
  {
    title: 'Stop sensitive questions early',
    text: 'With a rule in Purview, a question with a card number or a health record stops before any system hears of it.',
    proof: 'dlp',
  },
  {
    title: 'Connect only the tools that people need',
    text: 'Copilot can only send what a tool asks for. A tool that nobody approved asks for nothing.',
    proof: 'approved',
  },
  {
    title: 'Let people sign in as themselves',
    text: 'Then the system shows them what they may see, and nothing else. A key for everybody shows everything to everybody.',
    proof: 'own-account',
  },
  {
    title: 'Know where the system is',
    text: 'For the European Union, Microsoft keeps Copilot inside the EU Data Boundary. A system of a supplier is not a part of that.',
  },
];
