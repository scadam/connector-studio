import { ACCESS_LABEL, type Tool } from '@studio/core';

export const inputsOf = (tool: Tool) =>
  Object.entries(
    (tool.inputSchema.properties ?? {}) as Record<string, { type?: string; description?: string; enum?: unknown[] }>,
  );

/** Marks the words that one text has and the other doesn't, so a small change can't hide in a long sentence. */
function Marked({ text, against }: { text: string; against: string }) {
  const known = new Set(against.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []);
  return text.split(/([\p{L}\p{N}_]+)/u).map((part, i) =>
    i % 2 && !known.has(part.toLowerCase()) ? (
      <mark key={i}>{part}</mark>
    ) : (
      // The parts never move, so their place is their name.
      <span key={i}>{part}</span>
    ),
  );
}

/** One side of a changed tool. Only the parts that differ are shown, so a changed input isn't lost under equal words. */
export function Compare({ title, tone, tool, other }: { title: string; tone: 'ok' | 'warn'; tool: Tool; other: Tool }) {
  const names = inputsOf(tool).map(([name]) => name);
  const inputs = JSON.stringify(tool.inputSchema) !== JSON.stringify(other.inputSchema);
  return (
    <div className={`note ${tone}`} style={{ display: 'block' }}>
      <b className="small">{title}</b>
      {tool.description !== other.description || !inputs ? (
        <p className="clip-4">
          {tool.description ? <Marked text={tool.description} against={other.description} /> : 'No description'}
        </p>
      ) : null}
      {inputs ? <p className="clip-2">Asks for: {names.join(', ') || 'nothing'}</p> : null}
      {tool.access !== other.access ? <p>{ACCESS_LABEL[tool.access]}</p> : null}
    </div>
  );
}
