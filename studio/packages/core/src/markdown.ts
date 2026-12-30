/*
 * Copilot answers in Markdown. This reads the parts of it that occur in answers, so a page can show them without
 * turning foreign text into HTML.
 */

export interface Span {
  text: string;
  as: 'plain' | 'strong' | 'code' | 'link';
  url?: string;
}
export type Block =
  | { kind: 'heading' | 'paragraph'; spans: Span[] }
  | { kind: 'list'; ordered: boolean; items: Span[][] }
  | { kind: 'table'; head: Span[][]; rows: Span[][][] }
  | { kind: 'code'; text: string };

const INLINE = /\*\*(.+?)\*\*|__(.+?)__|`([^`]+)`|\[([^\]]+)\]\((https:\/\/[^\s)]+)[^)]*\)/g;

/** Words with their weight. Copilot's own signs for its sources mean nothing here, so they go. */
export function spansOf(line: string): Span[] {
  const clean = line
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/\[\^\d+\^\]|【[^】]*】|\uE200[^\uE201]*\uE201/g, '')
    .replace(/<\/?[a-z][^>]*>/gi, '');
  const spans: Span[] = [];
  let from = 0;
  for (const m of clean.matchAll(INLINE)) {
    if (m.index > from) spans.push({ text: clean.slice(from, m.index), as: 'plain' });
    const [, strong, under, code, label, url] = m;
    if (label !== undefined) spans.push({ text: label.replace(/\*\*/g, ''), as: 'link', url: url! });
    else if (code !== undefined) spans.push({ text: code, as: 'code' });
    else spans.push({ text: (strong ?? under)!, as: 'strong' });
    from = m.index + m[0].length;
  }
  if (from < clean.length) spans.push({ text: clean.slice(from), as: 'plain' });
  return spans;
}

const cellsOf = (line: string): Span[][] =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => spansOf(cell.trim()));

export function blocksOf(markdown: string): Block[] {
  const blocks: Block[] = [];
  const lines = markdown.replace(/\r/g, '').split('\n');
  const isTable = (i: number) =>
    /^\s*\|/.test(lines[i] ?? '') && /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(lines[i + 1] ?? '');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim() || /^\s*([-*_]\s*){3,}$/.test(line)) continue;
    if (/^\s*```/.test(line)) {
      const from = i + 1;
      while (i + 1 < lines.length && !/^\s*```/.test(lines[i + 1]!)) i++;
      blocks.push({ kind: 'code', text: lines.slice(from, i + 1).join('\n') });
      i++;
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({ kind: 'heading', spans: spansOf(heading[1]!) });
      continue;
    }
    if (isTable(i)) {
      const head = cellsOf(line);
      const rows: Span[][][] = [];
      for (i += 2; i < lines.length && /^\s*\|/.test(lines[i]!); i++) rows.push(cellsOf(lines[i]!));
      i--;
      blocks.push({ kind: 'table', head, rows });
      continue;
    }
    const item = /^\s*(?:([-*•])|(\d+)[.)])\s+(.*)$/.exec(line);
    if (item) {
      const ordered = item[2] !== undefined;
      const last = blocks.at(-1);
      const spans = spansOf(item[3]!);
      if (last?.kind === 'list' && last.ordered === ordered && lines[i - 1]?.trim()) last.items.push(spans);
      else blocks.push({ kind: 'list', ordered, items: [spans] });
      continue;
    }
    const last = blocks.at(-1);
    const spans = spansOf(line.trim());
    // Lines that follow each other belong to one paragraph.
    if (last?.kind === 'paragraph' && lines[i - 1]?.trim()) last.spans.push({ text: ' ', as: 'plain' }, ...spans);
    else blocks.push({ kind: 'paragraph', spans });
  }
  return blocks;
}
