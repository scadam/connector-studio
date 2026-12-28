import type { Demo, DemoAnswer, DemoChange, DemoData, DemoRecord, RawTool } from '@studio/core';
import records from '@studio/core/data/demo-records.json';
import demos from '@studio/core/data/demos.json';

/** Only the fields that change. A new record is whole, and null stands for one that is gone. */
type Rows = Record<string, Record<string, DemoRecord | null>>;

/** A demo's first records, and what each suggested question gets back and changes. */
interface Exported extends DemoData {
  answers: {
    answer: Record<string, unknown>;
    changes: DemoChange[];
    tables: Rows;
    /** What is different once these other questions have changed something, for every combination that matters. */
    after: { done: number[]; answer: Record<string, unknown>; gone: string[]; tables: Rows }[];
  }[];
}

const RECORDS = records as unknown as Record<string, Exported>;
const DEMOS = new Map((demos as unknown as Demo[]).map((d) => [d.id, d]));

const DONE = 'This was done already. Press Start again to try it once more.';
const UNKNOWN =
  'With made-up data, only the suggested questions get an answer. In your own tenant, this tool really runs.';

/**
 * The demo systems of the made-up tenant. None of them runs here, so they can only play the suggested questions. The real
 * ones worked out beforehand what each question answers and changes.
 */
export class SampleDemos {
  private readonly kept = new Map<string, { data: DemoData; asked: Set<number> }>();

  private open(id: string, again = false) {
    const known = this.kept.get(id);
    if (known && !again) return known;
    const { answers: _, ...data } = structuredClone(RECORDS[id]!);
    const opened = { data, asked: new Set<number>() };
    this.kept.set(id, opened);
    return opened;
  }

  data = (id: string, reset = false): DemoData => this.open(id, reset).data;

  tools = (id: string): RawTool[] => DEMOS.get(id)?.tools ?? [];

  ask(id: string, question: number): DemoAnswer {
    const { data, asked } = this.open(id);
    const { answer, changes, tables, after } = structuredClone(RECORDS[id]!.answers[question]!);
    if (changes.length && asked.has(question)) return { answer: { message: DONE, done: false }, data };
    // What people changed before counts, or "What is waiting for me?" would still list what they just approved.
    const now = after.filter((a) => a.done.every((q) => asked.has(q))).sort((a, b) => b.done.length - a.done.length)[0];
    if (now) {
      Object.assign(answer, now.answer);
      for (const field of now.gone) delete answer[field];
      for (const [table, rows] of Object.entries(now.tables)) {
        for (const [key, row] of Object.entries(rows)) Object.assign(tables[table]![key]!, row);
      }
    }
    asked.add(question);
    for (const [table, rows] of Object.entries(tables)) {
      const kept = data.tables[table]!;
      for (const [key, row] of Object.entries(rows)) {
        if (row) kept[key] = { ...kept[key], ...row };
        else delete kept[key];
      }
    }
    const at = new Date().toISOString();
    data.changes.push(...changes.map((c) => ({ ...c, at })));
    data.changed ||= changes.length > 0;
    return { answer, data };
  }

  /** Answers a call to a tool like the suggested question that makes the same call. */
  run(id: string, tool: string, args: Record<string, unknown>): string {
    const given = Object.entries(args).filter(([, value]) => value !== '' && value !== undefined);
    const question = (DEMOS.get(id)?.asks ?? []).findIndex(
      (a) => a.tool === tool && given.every(([name, value]) => String(a.args?.[name]) === String(value)),
    );
    return question < 0 ? UNKNOWN : JSON.stringify(this.ask(id, question).answer, null, 2);
  }
}
