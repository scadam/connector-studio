import type { Connection, Skill } from './model.ts';
import { isPublished } from './paths.ts';
import { callable, publishedName } from './tools.ts';
import { listOf } from './words.ts';

/** What Copilot calls a tool. An AI Gateway puts the connection's prefix in front of its name. */
export const calledName = (c: Connection, tool: string) =>
  isPublished(c) && c.gateway?.kind === 'ai-gateway' ? publishedName(c.gateway.namespace, tool) : tool;

/** A first draft that a person edits: what the connection is for, its tools, and the habits that keep people safe. */
export function draftSkill(connections: Connection[], slug: string): Skill {
  const lines: string[] = [];
  const names = connections.map((c) => c.displayName);
  const joined = listOf(names) || 'this system';
  lines.push(`Help the person get things done in ${joined}.`, '');
  for (const c of connections) {
    const tools = callable(c.tools);
    const label = (t: (typeof tools)[number]) => {
      const first = t.description.split(/(?<=[.!?])\s/)[0]?.trim() ?? '';
      return `- \`${calledName(c, t.name)}\`: ${first || t.title || t.name}`;
    };
    const read = tools.filter((t) => t.access === 'read');
    const change = tools.filter((t) => t.access !== 'read');
    if (read.length) lines.push(`## Look things up in ${c.displayName}`, '', ...read.map(label), '');
    if (change.length) {
      lines.push(`## Make changes in ${c.displayName}`, '', ...change.map(label), '');
      lines.push('Before you use one of these, say exactly what will change and wait for the person to agree.', '');
    }
  }
  lines.push(
    '## How to answer',
    '',
    '- Lead with the answer, then the detail that supports it.',
    '- Include the record number or link, so the person can check it.',
    "- If a tool finds nothing, say so. Don't fill the gap with a guess.",
    '- If a tool is refused, explain that access is controlled by the organization, and stop.',
  );
  return {
    name: slug,
    description: `Use when the user asks to look something up or get something done in ${joined}.`.slice(0, 1024),
    body: lines.join('\n'),
  };
}
