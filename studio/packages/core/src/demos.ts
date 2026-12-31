import { asideOf, betweenOf } from './facts.ts';
import type { PathId, PluginInput } from './model.ts';
import { isManaged, type Vendor, vendorOf } from './paths.ts';
import type { RawTool } from './tools.ts';
import { closeTo, inWords } from './words.ts';

/*
 * Demo systems: stand-ins for well-known business systems, with made-up records that Copilot can read and change. They
 * are written in Python (demo-systems). `python -m demo_systems export` writes `data/demos.json`, which says what
 * each one offers, and `data/demo-records.json` with the records it starts with.
 */

export interface DemoColumn {
  title: string;
  field: string;
  kind: 'text' | 'person' | 'date' | 'money' | 'number' | 'percent' | 'status';
  /** A second field, shown smaller below the first. */
  under: string;
}

/** One page of the system: a list, or a board with a column for each group. */
export interface DemoScreen {
  title: string;
  table: string;
  columns: DemoColumn[];
  group: string;
  order: string[];
  board: boolean;
  /** A field. With a minus in front, the highest comes first. */
  sort: string;
  only: Record<string, unknown>;
  /** How many records it starts with. */
  count: number;
}

export type DemoTone = 'ok' | 'warn' | 'stop' | 'info' | 'calm';

export interface Demo {
  id: string;
  product: string;
  vendor: string;
  area: string;
  segment: 'enterprise' | 'smb' | 'both';
  about: string;
  tools: RawTool[];
  /** Things to ask Copilot, each with the call that answers it. The inputs are null when they depend on the date. */
  asks: { text: string; tool: string; args: Record<string, unknown> | null }[];
  skill: { name: string; description: string; body: string };
  screens: DemoScreen[];
  /** Color of each status. */
  tones: Record<string, DemoTone>;
}

/** What a list of demos needs. The rest is large, so it is fetched for one demo at a time. */
export interface DemoSummary extends Pick<Demo, 'id' | 'product' | 'vendor' | 'area' | 'segment' | 'about'> {
  reads: number;
  changes: number;
  /** What people can ask it, with the tool that has the answer, and the skill that belongs to it. */
  asks: { text: string; tool: string }[];
  skill: string;
  /** Its screens, and how many records each one shows. */
  screens: Pick<DemoScreen, 'title' | 'count'>[];
}

export type DemoRecord = Record<string, unknown>;

export interface DemoChange {
  table: string;
  key: string;
  kind: 'added' | 'changed' | 'removed';
  fields: string[];
  at: string;
  by: string;
  tool: string;
  title: string;
}

/** The records of a demo as the signed-in person sees them. */
export interface DemoData {
  system: string;
  start: string;
  today: string;
  /** The signed-in person, and the job they have in it. */
  me: string;
  job: string;
  /** The suggested questions, in the words that this person would use. */
  asks: string[];
  /** False until somebody changes something. */
  changed: boolean;
  changes: DemoChange[];
  tables: Record<string, Record<string, DemoRecord>>;
}

/** What a suggested question got back, and the records afterwards. */
export interface DemoAnswer {
  answer: Record<string, unknown>;
  data: DemoData;
}

export const findDemos = (demos: DemoSummary[], text: string) => {
  const words = text.trim().toLowerCase().split(/\s+/);
  const found = demos.filter((d) => {
    const all = `${d.product} ${d.vendor} ${d.area} ${d.about}`.toLowerCase();
    return words.every((w) => all.includes(w));
  });
  return found.length ? found : closeTo(demos, (d) => d.product, text);
};

/** How somebody wants a demo to be reached. A private system can be behind the customer's gateway as well. */
export interface DemoWay {
  path: PathId;
  inside?: boolean;
  /** Set for API Management, instead of the AI Gateway. */
  apim?: boolean;
  /** Set for a gateway of another vendor, instead of the AI Gateway. */
  vendor?: Vendor | undefined;
  /** Set for a system that an administrator approves in Agent 365, instead of one that WIQD connects. */
  registered?: boolean;
}

/** What sets the plugins and addresses of a demo apart when somebody connects it on more than one path. */
function wayOf({ path, inside, apim, vendor, registered }: DemoWay): { brief: string; tail: string } {
  if (path === 'direct') return { brief: 'demo, direct', tail: '-direct' };
  if (path === 'managed') {
    return registered ? { brief: 'demo, A365', tail: '-ext' } : { brief: 'demo, hosted', tail: '-a365' };
  }
  if (path === 'extended') {
    return registered ? { brief: 'demo, VNet', tail: '-extin' } : { brief: 'demo, inside', tail: '-inside' };
  }
  if (vendor === 'kong') return { brief: 'demo, Kong', tail: '-kong' };
  if (vendor === 'litellm') return { brief: 'demo, LiteLLM', tail: '-llm' };
  if (apim) return { brief: 'demo, APIM', tail: '-apim' };
  return inside ? { brief: 'demo, private', tail: '-vnet' } : { brief: 'demo', tail: '' };
}

export const demoName = (d: Pick<Demo, 'product'>, way: DemoWay) =>
  `${d.product} (${['demo', asideOf(way)].filter(Boolean).join(', ')})`;

/** Microsoft 365 allows 30 characters. A long name loses its first word, such as SAP. */
export function demoPluginName({ product }: Pick<Demo, 'product'>, way: DemoWay): string {
  const name = `${product} (${wayOf(way).brief})`;
  return name.length <= 30 ? name : name.replace(/^\S+ /, '').slice(0, 30);
}

/**
 * Part of the connection's address. AI models see each tool as `mcp__<this>__<tool>`, and some of them stop at 64
 * characters, so it stays short.
 */
export const demoSlug = (id: string, way: DemoWay) => `${id}-demo${wayOf(way).tail}`;

/** What LiteLLM calls a demo. It goes in front of each tool's name, so a long one has to be shorter. */
export const liteName = (id: string): string => (id.length > 10 ? id.slice(0, 7) : id);

/** What a connection calls a tool of its demo. In LiteLLM, two servers can have tools of the same name. */
export const demoTool = (c: { demo: string } & Parameters<typeof vendorOf>[0], tool: string): string =>
  vendorOf(c) === 'litellm' ? `${liteName(c.demo)}-${tool}` : tool;

/** The first question that only looks something up. It proves a new connection without changing anything. */
export function firstLook(d: Demo) {
  const reads = new Set(d.tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name));
  const ask = d.asks.find((a) => a.args && reads.has(a.tool));
  return ask ? { text: ask.text, tool: ask.tool, args: ask.args! } : null;
}

/** Microsoft 365 wants to know who publishes a plugin. For a demo, that is the made-up company. */
export const MAKER: PluginInput['publisher'] = {
  name: 'Contoso',
  website: 'https://www.microsoft.com',
  privacy: 'https://privacy.microsoft.com/privacystatement',
  terms: 'https://www.microsoft.com/servicesagreement',
};

/** What a demo's plugin is, in the 80 characters that Microsoft 365 allows. */
function demoSummary({ product }: Pick<Demo, 'product'>, { path, registered }: DemoWay): string {
  const { title, short } = betweenOf(path, registered ? 'registered' : 'connected');
  return `Try ${product} with made-up data. Path: ${isManaged(path) ? short : title}.`;
}

/** A plugin for one demo, with the instructions that the demo brings along. */
export const demoPlugin = (d: Demo, way: DemoWay, connection: string): PluginInput => ({
  name: demoPluginName(d, way),
  summary: demoSummary(d, way),
  description: `${d.about} A demo from Copilot Connector Studio. Every record in it is made up, and it has no link to ${d.vendor}`,
  version: '1.0.0',
  publisher: MAKER,
  skills: [d.skill],
  connections: [connection],
  audience: { kind: 'me', groups: [] },
});

/** Which of the Studio's own demos an address belongs to. Empty for every other address. */
export function demoAt(url: string, hosts: string[], ids: ReadonlySet<string>): string {
  if (!URL.canParse(url)) return '';
  const { origin, pathname } = new URL(url);
  const [, id = '', end = '', ...rest] = pathname.split('/');
  const own = hosts.some((h) => h && new URL(h).origin === origin);
  return own && ids.has(id) && end === 'mcp' && !rest.length ? id : '';
}

// ---- Showing its records --------------------------------------------------------------------------------------------

/** Names of fields that say too little once they are split into words. */
const LABEL: Record<string, string> = {
  gid: 'ID',
  hs_object_id: 'ID',
  createdate: 'Created',
  hs_lastmodifieddate: 'Last changed',
  hs_v2_date_entered_current_stage: 'In this stage since',
  dealstage: 'Stage ID',
  dealstage_label: 'Stage',
  jobtitle: 'Job title',
  lifecyclestage: 'Lifecycle stage',
  clickthroughratio: 'Click-through rate',
  resolutiondate: 'Resolved',
  cmdb_ci: 'Configuration item',
  rfc: 'Change request',
  sysapproval: 'Approval for',
  sys_created_on: 'Created',
  sys_updated_on: 'Updated',
  'What.Name': 'Related to',
  InvoicingParty: 'Invoicing party ID',
  SupplierInvoiceIDByInvcgParty: "Supplier's invoice number",
  PurReqnItemCurrency: 'Currency',
  GLAccount: 'G/L account',
  jobReqId: 'Job requisition',
  addUserName: 'Added by',
  todoEntryId: 'To-do ID',
  via_followup_source_id: 'Follow-up of',
  num_tasks: 'Tasks',
  num_completed_tasks: 'Tasks done',
  TxnDate: 'Date',
  MRPElementAvailyOrRqmtDate: 'Available or needed on',
  MRPElementCategoryName: 'Kind',
  MRPElement: 'Document',
};

/** What a field is called on a screen. HubSpot and Salesforce put marks on names, which mean nothing to people. */
export const fieldLabel = (field: string): string =>
  LABEL[field] ?? inWords(field.replace(/^hs_|__c$|\.Name$/g, '')).replace(/ date time$/, '');

/** One line of an answer, for people to read. */
export interface AnswerLine {
  key: string;
  depth: number;
  label: string;
  /** Undefined for a heading. */
  value: unknown;
  /** The first line of one record out of a list. */
  first: boolean;
}

/** Lays out what a system sent back: a line for each value, with records and lists indented below their name. */
export function answerLines(value: unknown, depth = 0, path = ''): AnswerLine[] {
  const plain = (v: unknown) => typeof v !== 'object' || v === null;
  const empty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
  return Object.entries(value ?? {}).flatMap(([name, v]) => {
    const key = `${path}/${name}`;
    const line = { key, depth, label: fieldLabel(name), first: false };
    if (empty(v)) return [];
    if (plain(v) || (Array.isArray(v) && v.every(plain))) return [{ ...line, value: v }];
    if (!Array.isArray(v)) return [{ ...line, value: undefined }, ...answerLines(v, depth + 1, key)];
    // What a record starts with, such as its number, stands for the whole record.
    const items = v.flatMap((item: unknown, i) =>
      answerLines(item, depth + 1, `${key}/${i}`).map((l, n) =>
        n ? { ...l, depth: l.depth + 1 } : { ...l, first: true },
      ),
    );
    return [{ ...line, value: undefined }, ...items];
  });
}

/** The records on one screen, in the order that the system would show them. */
export function rowsOf(screen: DemoScreen, data: DemoData): { key: string; row: DemoRecord }[] {
  const rows = Object.entries(data.tables[screen.table] ?? {})
    .map(([key, row]) => ({ key, row }))
    .filter(({ row }) => Object.entries(screen.only).every(([k, v]) => row[k] === v));
  const field = screen.sort.replace(/^-/, '');
  if (!field) return rows;
  const down = screen.sort.startsWith('-') ? -1 : 1;
  return rows.sort((a, b) => down * compare(a.row[field], b.row[field]));
}

const compare = (a: unknown, b: unknown): number =>
  typeof a === 'number' && typeof b === 'number' ? a - b : String(a ?? '').localeCompare(String(b ?? ''));

/** The rows of a screen under their groups, in the system's order. Groups it doesn't name come last. */
export function groupsOf(screen: DemoScreen, data: DemoData) {
  const groups = new Map<string, { key: string; row: DemoRecord }[]>();
  for (const name of screen.board ? screen.order : []) groups.set(name, []);
  const rows = rowsOf(screen, data);
  const place = (name: string) => (screen.order.includes(name) ? screen.order.indexOf(name) : screen.order.length);
  const names = [...new Set(rows.map(({ row }) => String(row[screen.group] ?? '')))].sort(
    (a, b) => place(a) - place(b),
  );
  for (const name of names) groups.set(name, []);
  for (const r of rows) groups.get(String(r.row[screen.group] ?? ''))!.push(r);
  return [...groups].map(([name, all]) => ({ name, rows: all }));
}

/** The newest change to each record, by table and key. */
export function latestChanges(data: DemoData): Map<string, DemoChange> {
  const latest = new Map<string, DemoChange>();
  for (const c of data.changes) {
    const id = `${c.table}/${c.key}`;
    const before = latest.get(id);
    // A record that was added and then edited is still a new one, and all of its edited fields matter.
    latest.set(
      id,
      before ? { ...c, kind: merged(before, c), fields: [...new Set([...before.fields, ...c.fields])] } : c,
    );
  }
  return latest;
}

const merged = (before: DemoChange, now: DemoChange): DemoChange['kind'] =>
  now.kind === 'changed' && before.kind === 'added' ? 'added' : now.kind;

/** One thing that somebody did, and the record that it was about. */
export interface DemoStep {
  title: string;
  by: string;
  at: string;
  /** What the record is called, and where it is, as `table/key`. Empty once it is gone. */
  name: string;
  record: string;
}

/** What people did, newest first. One tool call often touches several records. */
export function stepsOf(demo: Demo, data: DemoData): DemoStep[] {
  const calls: DemoChange[][] = [];
  for (const c of data.changes) {
    const last = calls.at(-1)?.[0];
    if (last?.tool === c.tool && last.at === c.at && last.by === c.by) calls.at(-1)!.push(c);
    else calls.push([c]);
  }
  const screenOf = (c: DemoChange) => demo.screens.find((s) => s.table === c.table);
  return calls.reverse().map((all) => {
    // Lines and history entries have no screen of their own. The record that they belong to usually has.
    const main = all.find(screenOf) ?? all[0]!;
    const row = data.tables[main.table]?.[main.key];
    const field = screenOf(main)?.columns[0];
    const words = (value: unknown) => (typeof value === 'string' ? value : '');
    const first = words(row?.[field?.field ?? '']);
    // An order number alone says little, so what was ordered goes with it.
    const more = /^[\d\W]+$/.test(first) ? words(row?.[field?.under ?? '']) : '';
    const name = [first, more].filter(Boolean).join(' · ') || words(row?.name) || words(row?.title) || main.key;
    const { title, by, at } = main;
    return { title, by, at, name, record: row ? `${main.table}/${main.key}` : '' };
  });
}
