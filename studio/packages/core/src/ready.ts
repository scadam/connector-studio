/*
 * What has to be in place before somebody can show everything. Some of it can be looked up, and the rest only a person
 * can see. Each check says why it matters and where to change it.
 */

export const READY = [
  {
    id: 'copilot',
    title: 'Copilot answers this Studio',
    why: 'You can ask it real questions from here.',
    fix: 'Open Start-Studio and update the Studio. You also need a Copilot license.',
    url: '',
  },
  {
    id: 'plugin',
    title: 'A plugin of yours is in Copilot',
    why: 'Without one, Copilot has nothing of yours to call.',
    fix: 'Create the standard demo.',
    url: '/workspaces?create=standard',
  },
  {
    id: 'approval',
    title: 'An administrator approved what you registered',
    why: 'Until then, nobody can use a system that is registered in Agent 365.',
    fix: 'Approve it in the Microsoft 365 admin center, under Agents, Tools, Requests.',
    url: '',
  },
  {
    id: 'litellm',
    title: 'Agent 365 knows your LiteLLM',
    why: 'Administrators then see its systems, and can block them.',
    fix: 'Add it once in the Microsoft 365 admin center. The Studio has its address and key.',
    url: '',
  },
  {
    id: 'audit',
    title: 'You may search the audit log',
    why: 'It proves who asked, when, and with which tool.',
    fix: 'In Purview, get into the role group “Audit Reader”.',
    url: 'https://purview.microsoft.com',
  },
  {
    id: 'inventory',
    title: 'Defender knows your plugins',
    why: 'You can open them in the inventory, and search them.',
    fix: 'Switch on Security for AI in Defender. You need a role such as Security Reader.',
    url: 'https://security.microsoft.com/securitysettings/security_for_ai',
  },
  {
    id: 'activities',
    title: 'Defender gets the activities of Microsoft 365',
    why: 'Without them, a search there finds no question and no call.',
    fix: 'In Defender: Settings, Security for AI, Get started, “Microsoft 365 activities”.',
    url: 'https://security.microsoft.com/securitysettings/security_for_ai',
  },
  {
    id: 'words',
    title: 'You may read the words in DSPM',
    why: 'Otherwise you see that somebody asked, but not what.',
    fix: 'In Purview: Settings, Role groups, “Data Security AI Content Viewers”.',
    url: 'https://purview.microsoft.com',
  },
  {
    id: 'dlp',
    title: 'Purview stops a question with a card number',
    why: 'It proves that sensitive information never reaches a tool.',
    fix: 'In Data Loss Prevention, switch on the default policy for Copilot, or create one. It takes up to four hours.',
    url: 'https://purview.microsoft.com/datalossprevention',
  },
  {
    id: 'danger',
    title: 'Defender may stop a call',
    why: 'Its own rule only records. One of yours can block.',
    fix: 'In Defender: Settings, Security for AI, Real-time protection. Create a rule.',
    url: 'https://security.microsoft.com/securitysettings/security_for_ai?tabid=realTimeProtection',
  },
] as const;
export type ReadyId = (typeof READY)[number]['id'];

/** "ask" when only a person can find out. */
export interface Readiness {
  id: ReadyId;
  state: 'on' | 'off' | 'ask';
  /** What the Studio found, or how to find out. */
  detail: string;
}
