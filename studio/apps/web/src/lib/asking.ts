import {
  addressesOf,
  askAgainAs,
  askAs,
  awaitsAdmin,
  type Connection,
  connectionsOf,
  type CopilotRun,
  type Door,
  doorsOf,
  doorsSeen,
  judgeRun,
  knew,
  nameParts,
  type Plugin,
  type PluginQuestion,
  questionsOf,
  type Verdict,
} from '@studio/core';
import { api } from './api.ts';
import { learn, useKnown } from './known.ts';
import { mineOf, useMine } from './mine.ts';
import { useQuery } from './query.ts';
import { ask } from './runs.ts';
import { useStudio } from './studio.ts';
import { useWorkspace } from './workspace.ts';

/** A connection of a plugin, and whether this person's account is connected to it. Null while nobody knows. */
export type KnownDoor = Door & { open: boolean | null };

/** Everything it takes to ask Copilot about one plugin. */
export interface Asking {
  plugin: Plugin;
  questions: PluginQuestion[];
  doors: KnownDoor[];
  /** Its systems that an administrator still has to approve. Until then, no question can work. */
  waits: Connection[];
  /** The connections that a question needs, and that nobody has seen working yet. */
  missing: (question: string) => KnownDoor[];
  judge: (run: CopilotRun) => Verdict;
  /** When a ready-made question last worked. Zero when it never did. */
  worked: (question: string) => number;
  /** Takes a person's word for it that these connections work. The next answer shows whether it is true. */
  trust: (doors: KnownDoor[]) => void;
  /** Asks. When Copilot goes another way although the account is connected, it asks once more, in clearer words. */
  send: (question: string, about?: string, named?: boolean) => { id: string; done: Promise<CopilotRun | null> };
}

const NONE: never[] = [];

/** Hands out what it takes to ask about any plugin. */
export function useAsker(): (plugin: Plugin) => Asking {
  const { me, config } = useStudio();
  const { all: workspaces } = useWorkspace();
  const connections = useQuery('connections', api.connections).data ?? NONE;
  const demos = useQuery('demos', api.demos).data ?? NONE;
  const known = useKnown(me.id);
  useMine();
  return (plugin) => {
    const only = plugin.skills.length === 1 ? plugin.skills[0]!.name : '';
    const ready = questionsOf(plugin, { connections, workspaces, demos });
    const own = mineOf(plugin.id).filter((text) => !ready.some((q) => q.text === text));
    const questions = [
      ...ready,
      ...own.map((text): PluginQuestion => ({ text, skill: only, tool: '', system: '', changes: false })),
    ];
    const key = (of: string) => `${plugin.id}/${of}`;
    const doors = doorsOf(plugin, connections, { id: me.id, tenantId: config.tenantId }).map((d): KnownDoor => ({
      ...d,
      // The made-up Copilot knows everybody.
      open: known.doors[key(d.key)]?.open ?? (config.mode === 'sample' ? true : null),
    }));
    const its = connectionsOf(plugin, connections);
    const systems = its.flatMap((c) => [c.displayName, nameParts(c.displayName).system]);
    const urls = addressesOf(plugin, connections);
    const judge = (run: CopilotRun) => judgeRun(run, plugin.titleId, { systems, urls });
    const find = (text: string) => questions.find((q) => q.text === text);
    const missing = (text: string) => {
      const { system = '' } = find(text) ?? {};
      return doors.filter((d) => d.open !== true && (!system || d.name === system));
    };
    return {
      plugin,
      questions,
      doors,
      waits: its.filter(awaitsAdmin),
      missing,
      judge,
      worked: (text) => {
        const last = known.asked[key(text)];
        return last?.ok ? last.at : 0;
      },
      trust: (list) => {
        const at = Date.now();
        learn(me.id, { doors: Object.fromEntries(list.map((d) => [key(d.key), { open: true, at }])) });
      },
      send: (text, about = '', named = true) => {
        const q = find(text);
        const skill = q?.skill ?? only;
        const connected = !missing(text).length;
        const elsewhere = (run: CopilotRun) => ['none', 'other'].includes(judge(run));
        return ask(text, {
          plugin: plugin.name,
          about,
          sent: named ? askAs(text, plugin.name, skill) : text,
          // Without the connection, other words wouldn't help.
          instead: (run) =>
            named && connected && elsewhere(run)
              ? askAgainAs(text, plugin.name, { skill, tool: q?.tool ?? '', system: q?.system ?? '' })
              : '',
          seen: (run) => {
            const at = Date.now();
            const found = doorsSeen(run, plugin, doors);
            // Copilot rarely says why it leaves out a plugin that somebody named. Nearly always, it is this.
            if (named && elsewhere(run) && knew(run, plugin.titleId) !== false)
              for (const d of missing(text)) found[d.key] ??= false;
            learn(me.id, {
              doors: Object.fromEntries(Object.entries(found).map(([k, open]) => [key(k), { open, at }])),
              ...(ready.includes(q!) ? { asked: { [key(text)]: { ok: judge(run) === 'used', at } } } : {}),
            });
          },
        });
      },
    };
  };
}
