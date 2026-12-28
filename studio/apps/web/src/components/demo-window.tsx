import { ArrowLeft16Regular, ChevronRight16Regular, Sparkle16Filled } from '@fluentui/react-icons';
import {
  type Demo,
  type DemoChange,
  type DemoColumn,
  type DemoData,
  type DemoRecord,
  type DemoScreen,
  fieldLabel,
  groupsOf,
  latestChanges,
  rowsOf,
} from '@studio/core';
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import { ago, capital } from '../lib/format.ts';
import { lookOf, lookStyle } from '../lib/looks.ts';
import { Paged, Pager, useSize } from './ui.tsx';

interface Shown {
  screen: DemoScreen;
  data: DemoData;
  tones: Demo['tones'];
  changes: Map<string, DemoChange>;
  flash: string;
  onOpen: (key: string) => void;
}

/** A demo system as people would see it: its own menu, lists and boards, with marks on what Copilot changed. */
export function DemoWindow({
  demo,
  data,
  at,
  onScreen,
  record,
  onRecord,
  flash,
}: {
  demo: Demo;
  data: DemoData;
  at: number;
  onScreen: (at: number) => void;
  /** The record that is open, as `table/key`. */
  record: string;
  onRecord: (id: string) => void;
  /** The record that changed while people were watching. */
  flash: string;
}) {
  const look = lookOf(demo.id);
  const screen = demo.screens[at] ?? demo.screens[0]!;
  const changes = useMemo(() => latestChanges(data), [data]);
  const [table = '', ...rest] = record.split('/');
  const key = rest.join('/');
  const open = data.tables[table]?.[key];
  const shown: Shown = {
    screen,
    data,
    tones: demo.tones,
    changes,
    flash,
    onOpen: (k) => onRecord(`${screen.table}/${k}`),
  };
  return (
    <section
      className={`demo-window menu-${look.menu.replace(' ', '-')} status-${look.status}`}
      style={lookStyle(look)}
      aria-label={`${demo.product}, a demo`}
    >
      <header className="demo-bar">
        <b>{demo.product}</b>
        <span className="demo-tag">Demo</span>
        <span className="demo-me">
          <span className="clip">{data.me}</span>
          <Face name={data.me} />
        </span>
      </header>
      <nav className="demo-menu" aria-label={`Pages of ${demo.product}`}>
        {demo.screens.map((s, i) => (
          <button key={s.title} type="button" aria-current={i === at ? 'page' : undefined} onClick={() => onScreen(i)}>
            <span className="clip">{s.title}</span>
          </button>
        ))}
      </nav>
      <div className="demo-page">
        {open ? (
          <RecordView
            demo={demo}
            data={data}
            table={table}
            id={key}
            row={open}
            change={changes.get(record)}
            onBack={() => onRecord('')}
          />
        ) : screen.board ? (
          <Board {...shown} />
        ) : (
          <Sheet {...shown} />
        )}
      </div>
    </section>
  );
}

// ---- A list ---------------------------------------------------------------------------------------------------------

/** Narrowest useful width of each kind of column, and its share of what is left. */
const WIDTH: Record<DemoColumn['kind'], [number, number]> = {
  text: [130, 1.3],
  person: [130, 1.2],
  status: [112, 1],
  date: [84, 0.75],
  money: [92, 0.8],
  number: [76, 0.6],
  percent: [90, 0.8],
};
const FIRST: [number, number] = [210, 2.3];
const GAP = 14;

/** The columns that fit, from the left. The first one always does. */
function fitting(columns: DemoColumn[], width: number): DemoColumn[] {
  let used = FIRST[0];
  return columns.filter((c, i) => {
    if (i) used += GAP + WIDTH[c.kind][0];
    return !i || used <= width;
  });
}

type Line =
  { kind: 'group'; name: string; count: number; more: boolean } | { kind: 'row'; key: string; row: DemoRecord };

const HEAD = 34;

/** Splits the rows into pages. A page that starts in the middle of a group repeats the group's name. */
function pagesOf(groups: ReturnType<typeof groupsOf>, named: boolean, space: number, height: number): Line[][] {
  const pages: Line[][] = [[]];
  let left = space;
  const add = (line: Line, size: number) => {
    pages.at(-1)!.push(line);
    left -= size;
  };
  const turn = (size: number) => {
    if (left >= size || !pages.at(-1)!.length) return false;
    pages.push([]);
    left = space;
    return true;
  };
  for (const { name, rows } of groups) {
    const title = (more: boolean): Line => ({ kind: 'group', name, count: rows.length, more });
    if (named) {
      turn(HEAD + height);
      add(title(false), HEAD);
    }
    for (const { key, row } of rows) {
      if (turn(height) && named) add(title(true), HEAD);
      add({ kind: 'row', key, row }, height);
    }
  }
  return pages;
}

function Sheet({ screen, data, tones, changes, flash, onOpen }: Shown) {
  const [ref, size] = useSize<HTMLDivElement>();
  const [page, setPage] = useState(0);
  const columns = fitting(screen.columns, size.width);
  const height = columns.some((c) => c.under) ? 50 : 40;
  const pages = useMemo(() => {
    const named = screen.group !== '';
    const groups = named ? groupsOf(screen, data) : [{ name: '', rows: rowsOf(screen, data) }];
    const all = pagesOf(groups, named, size.height - HEAD, height);
    return all.length > 1 ? pagesOf(groups, named, size.height - HEAD - 38, height) : all;
  }, [screen, data, size.height, height]);

  // A change that arrives while people watch turns to its page. Nothing else turns the page for them.
  const turnTo = useRef(pages);
  turnTo.current = pages;
  const measured = size.height > 0;
  useEffect(() => {
    if (!measured) return;
    const changed = flash.startsWith(`${screen.table}/`) ? flash.slice(screen.table.length + 1) : '';
    const on = turnTo.current.findIndex((p) => p.some((l) => l.kind === 'row' && l.key === changed));
    setPage(Math.max(0, on));
  }, [flash, screen.table, screen.title, measured]);

  const now = Math.min(page, pages.length - 1);
  const grid = {
    gridTemplateColumns: columns.map((c, i) => `minmax(0, ${(i ? WIDTH[c.kind] : FIRST)[1]}fr)`).join(' '),
  };
  return (
    <div className="demo-sheet" ref={ref}>
      {size.height ? (
        <>
          <div className="demo-rows" role="table" aria-label={screen.title}>
            <div className="demo-head" role="row" style={grid}>
              {columns.map((c) => (
                <span key={c.field} role="columnheader" className={`clip of-${c.kind}`}>
                  {c.title}
                </span>
              ))}
            </div>
            {pages[now]!.map((line) =>
              line.kind === 'group' ? (
                <div key={`group ${line.name}`} className="demo-group" role="row">
                  <b role="cell">
                    {pretty(line.name) || 'No group'} <span>{line.more ? 'continued' : line.count}</span>
                  </b>
                </div>
              ) : (
                <Row
                  key={line.key}
                  id={line.key}
                  row={line.row}
                  columns={columns}
                  grid={grid}
                  height={height}
                  tones={tones}
                  change={changes.get(`${screen.table}/${line.key}`)}
                  onOpen={onOpen}
                />
              ),
            )}
          </div>
          {pages.length > 1 ? <Pager page={now} pages={pages.length} go={setPage} label={screen.title} /> : null}
        </>
      ) : null}
    </div>
  );
}

function Row({
  id,
  row,
  columns,
  grid,
  height,
  tones,
  change,
  onOpen,
}: {
  id: string;
  row: DemoRecord;
  columns: DemoColumn[];
  grid: CSSProperties;
  height: number;
  tones: Demo['tones'];
  change: DemoChange | undefined;
  onOpen: (key: string) => void;
}) {
  const added = change?.kind === 'added';
  return (
    <div
      className={`demo-row ${change ? 'touched' : ''}`}
      role="row"
      style={{ ...grid, height }}
      title={change ? whoDid(change) : undefined}
      onClick={() => onOpen(id)}
    >
      {columns.map((c, i) => {
        const lit = change && (added ? i === 0 : change.fields.some((f) => f === c.field || f === c.under));
        return (
          <span key={c.field} role="cell" className={`demo-cell of-${c.kind} ${lit ? 'lit' : ''}`}>
            {i === 0 ? (
              <button type="button" className="demo-open" onClick={(e) => (e.stopPropagation(), onOpen(id))}>
                <Value column={c} row={row} tones={tones} />
              </button>
            ) : (
              <Value column={c} row={row} tones={tones} />
            )}
            {i === 0 && added ? <em className="demo-new">New</em> : null}
          </span>
        );
      })}
    </div>
  );
}

// ---- A board --------------------------------------------------------------------------------------------------------

function Board(props: Shown) {
  const { screen, data, tones, changes, onOpen } = props;
  const [ref, size] = useSize<HTMLDivElement>();
  const groups = groupsOf(screen, data);
  // Columns need room for words. In a narrow window, the same groups become a list.
  if (size.width && size.width / groups.length < 165) return <Sheet {...props} />;
  const [title, ...others] = screen.columns;
  const of = (...kinds: DemoColumn['kind'][]) => others.find((c) => kinds.includes(c.kind));
  const [status, when, person, amount] = [of('status'), of('date'), of('person'), of('money', 'number', 'percent')];
  return (
    <div
      className="demo-board"
      ref={ref}
      style={{ gridTemplateColumns: `repeat(${Math.max(1, groups.length)}, minmax(0, 1fr))` }}
    >
      {size.height
        ? groups.map((g) => (
            <section key={g.name} aria-label={g.name}>
              <h3>
                <span className="clip">{pretty(g.name)}</span> <span>{g.rows.length}</span>
              </h3>
              <Paged
                label={g.name}
                items={g.rows}
                height={102}
                gap={8}
                keyOf={(r) => r.key}
                render={({ key, row }) => {
                  const change = changes.get(`${screen.table}/${key}`);
                  return (
                    <button
                      type="button"
                      className={`demo-card ${change ? 'touched' : ''}`}
                      title={change ? whoDid(change) : undefined}
                      onClick={() => onOpen(key)}
                    >
                      <b className="clip-2">{text(row[title!.field])}</b>
                      <span className="demo-card-facts">
                        {status ? <Value column={status} row={row} tones={tones} /> : null}
                        {when ? <span>{dateWords(row[when.field], true)}</span> : null}
                      </span>
                      <span className="demo-card-facts">
                        {person ? <Value column={{ ...person, under: '' }} row={row} tones={tones} /> : null}
                        {change?.kind === 'added' ? (
                          <em className="demo-new">New</em>
                        ) : amount && !blank(row[amount.field]) ? (
                          <Amount column={amount} row={row} tones={tones} />
                        ) : null}
                      </span>
                    </button>
                  );
                }}
              />
            </section>
          ))
        : null}
    </div>
  );
}

// ---- One record -----------------------------------------------------------------------------------------------------

function RecordView({
  demo,
  data,
  table,
  id,
  row,
  change,
  onBack,
}: {
  demo: Demo;
  data: DemoData;
  table: string;
  id: string;
  row: DemoRecord;
  change: DemoChange | undefined;
  onBack: () => void;
}) {
  const screen = demo.screens.find((s) => s.table === table);
  const known = new Map((screen?.columns ?? []).map((c) => [c.field, c]));
  const name = screen ? text(row[screen.columns[0]!.field]) : id;
  const fields = Object.entries(row).filter(([, v]) => !blank(v));
  const long = fields.filter(([f, v]) => f !== screen?.columns[0]?.field && isLong(v));
  const short = fields.filter(([f, v]) => f !== screen?.columns[0]?.field && !isLong(v));
  const lit = (field: string) => change !== undefined && (change.kind === 'added' || change.fields.includes(field));
  return (
    <div className="demo-record">
      <div className="row">
        <button type="button" className="demo-back" onClick={onBack}>
          <ArrowLeft16Regular /> {screen?.title ?? 'Back'}
        </button>
        <ChevronRight16Regular className="muted" />
        <h2 className="clip grow" title={name}>
          {name || id}
        </h2>
      </div>
      {change ? (
        <p className="demo-change">
          <Sparkle16Filled /> {whoDid(change)}
        </p>
      ) : null}
      <div className={`demo-record-body ${long.length ? 'two-parts' : ''}`}>
        <Paged
          label="Details"
          items={short}
          height={42}
          minWidth={190}
          maxColumns={3}
          gap={12}
          keyOf={([f]) => f}
          render={([field, value]) => {
            const column = known.get(field);
            return (
              <div className={`demo-fact ${lit(field) ? 'lit' : ''}`}>
                <small>{column?.title ?? fieldLabel(field)}</small>
                {column ? (
                  <Value column={{ ...column, under: '' }} row={row} tones={demo.tones} />
                ) : (
                  <span className="clip" title={text(value)}>
                    {field.toLowerCase().includes('status') || demo.tones[String(value)] ? (
                      <Status value={value} tones={demo.tones} />
                    ) : (
                      text(value)
                    )}
                  </span>
                )}
              </div>
            );
          }}
        />
        {long.length ? (
          <Paged
            label="More details"
            items={long}
            height={112}
            gap={12}
            keyOf={([f]) => f}
            render={([field, value]) => (
              <div className={`demo-fact ${lit(field) ? 'lit' : ''}`}>
                <small>{known.get(field)?.title ?? fieldLabel(field)}</small>
                {Array.isArray(value) ? (
                  <ul className="demo-lines">
                    {value.slice(0, value.length > 4 ? 3 : 4).map((v, i) => (
                      <li key={i} className="clip" title={text(v)}>
                        {text(v)}
                      </li>
                    ))}
                    {value.length > 4 ? <li className="muted">and {value.length - 3} more</li> : null}
                  </ul>
                ) : (
                  <span className="clip-4" title={text(value)}>
                    {text(value)}
                  </span>
                )}
              </div>
            )}
          />
        ) : null}
      </div>
      <span className="sr">{data.system}</span>
    </div>
  );
}

// ---- Values ---------------------------------------------------------------------------------------------------------

/** A number on a card, where no column title says what it counts: "64 rooms". */
const Amount = (props: { column: DemoColumn; row: DemoRecord; tones: Demo['tones'] }) => {
  const { column, row } = props;
  if (column.kind !== 'number') return <Value {...props} column={{ ...column, under: '' }} />;
  const what = column.title.toLowerCase();
  return (
    <span className="clip">
      {text(row[column.field])} {row[column.field] === 1 ? what.replace(/s$/, '') : what}
    </span>
  );
};

function Value({ column, row, tones }: { column: DemoColumn; row: DemoRecord; tones: Demo['tones'] }) {
  const value = row[column.field];
  const currency = column.kind === 'money' ? currencyOf(row, column) : '';
  // The amount already shows its currency.
  const under = column.under && row[column.under] !== currency ? text(row[column.under]) : '';
  if (column.kind === 'status') return blank(value) ? null : <Status value={value} tones={tones} />;
  if (column.kind === 'percent' && typeof value === 'number') {
    return (
      <span className="demo-percent">
        <i>
          <i style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
        </i>
        {value}%
      </span>
    );
  }
  const words =
    currency && typeof value === 'number'
      ? money(value, currency)
      : column.kind === 'date'
        ? dateWords(value)
        : text(value);
  const main = (
    <span className="clip" title={words}>
      {words}
    </span>
  );
  if (column.kind === 'person' && words) {
    return (
      <span className="demo-person">
        <Face name={words} />
        <span className="demo-two">
          {main}
          {under ? <small className="clip">{under}</small> : null}
        </span>
      </span>
    );
  }
  return under ? (
    <span className="demo-two">
      {main}
      <small className="clip" title={under}>
        {under}
      </small>
    </span>
  ) : (
    main
  );
}

const Status = ({ value, tones }: { value: unknown; tones: Demo['tones'] }) => (
  <span className={`demo-status ${tones[String(value)] ?? 'calm'}`}>
    <span className="clip">{pretty(String(value))}</span>
  </span>
);

/** Initials in a color that is always the same for one person. */
function Face({ name }: { name: string }) {
  const hue = [...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7);
  const [first = '', ...others] = name.split(/\s+/);
  return (
    <span className="demo-face" aria-hidden="true" style={{ '--hue': hue } as CSSProperties}>
      {(first[0] ?? '') + (others.at(-1)?.[0] ?? '')}
    </span>
  );
}

export const whoDid = (c: DemoChange) => `${c.by}, with “${c.title}”, ${ago(c.at)}`;

const blank = (v: unknown) =>
  v === null || v === undefined || v === '' || (Array.isArray(v) ? !v.length : typeof v === 'object' && isEmpty(v));
const isEmpty = (v: object) => !Object.keys(v).length;
const isLong = (v: unknown) =>
  (typeof v === 'string' && v.length > 64) || (Array.isArray(v) && (typeof v[0] === 'object' || text(v).length > 64));

const DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?(\.\d+)?Z?)?$/;

/** "Jan 12", with the year when it isn't this one, and the time for today. */
function dateWords(value: unknown, brief = false): string {
  if (typeof value !== 'string' || !DATE.test(value)) return text(value);
  // A day has no time zone. Read as UTC, it could turn into the day before.
  const at = new Date(value.length === 10 ? `${value}T12:00:00` : value);
  const now = new Date();
  if (value.length > 10 && at.toDateString() === now.toDateString()) {
    return at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }
  const year = brief || at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' as const };
  return at.toLocaleDateString('en-US', { day: 'numeric', month: 'short', ...year });
}

/** The currency beside an amount, or the one that the company keeps its books in. */
const currencyOf = (row: DemoRecord, { under }: DemoColumn) =>
  [row[under], row.currency, row.currencyCode].find((v) => typeof v === 'string' && /^[A-Z]{3}$/.test(v)) ?? 'USD';

const money = (value: number, currency: unknown) =>
  value.toLocaleString('en-US', {
    style: 'currency',
    currency: String(currency),
    ...(Number.isInteger(value) ? { maximumFractionDigits: 0 } : {}),
  });

/** Any value as words. Lists and nested records become one line. */
export function text(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return value.toLocaleString('en-US');
  if (typeof value === 'string') return DATE.test(value) ? dateWords(value) : value;
  const parts = (Array.isArray(value) ? value : Object.values(value)).map(text).filter(Boolean);
  return parts.join(Array.isArray(value) ? ', ' : ' · ');
}

/** `in_progress` becomes "In progress". Everything else is shown as the system wrote it. */
const pretty = (value: string) => (/^[a-z]+(_[a-z]+)*$/.test(value) ? capital(value.replaceAll('_', ' ')) : value);
