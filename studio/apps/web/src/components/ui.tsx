import {
  CheckmarkCircle20Filled,
  CheckmarkStarburst24Regular,
  ChevronLeft20Regular,
  ChevronRight20Regular,
  Cloud24Regular,
  Dismiss20Regular,
  ErrorCircle20Filled,
  Globe24Regular,
  Info20Filled,
  Info20Regular,
  MoreHorizontal20Regular,
  Router24Regular,
  ShieldLock24Regular,
  Warning20Filled,
} from '@fluentui/react-icons';
import {
  approvalStatus,
  awaitsAdmin,
  type Check,
  type Connection,
  nameParts,
  numberOf,
  PATH_FACTS,
  type PathId,
  type Status,
  STATUS_LABEL,
} from '@studio/core';
import {
  type ButtonHTMLAttributes,
  type CSSProperties,
  type Key,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { hold } from '../lib/version.ts';

export type Tone = 'ok' | 'warn' | 'stop' | 'info' | '';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  kind?: 'ghost' | 'quiet' | 'danger' | '';
  size?: 'big' | 'compact' | 'icon' | '';
  busy?: boolean;
  icon?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  kind = '',
  size = '',
  busy = false,
  icon,
  children,
  disabled,
  className = '',
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      className={`btn ${kind} ${size} ${className}`}
      disabled={disabled || busy}
      aria-busy={busy}
      {...rest}
    >
      {busy ? <span className="spin" /> : icon}
      {children}
    </button>
  );
}

export const Pill = ({ tone = '', children, title }: { tone?: Tone; children: ReactNode; title?: string }) => (
  <span className={`pill ${tone}`} title={title}>
    {children}
  </span>
);

const STATUS_TONE: Record<Status, Tone> = {
  released: 'ok',
  preview: 'warn',
  'not-available': 'stop',
  'not-documented': '',
};
export const StatusPill = ({ status }: { status: Status }) => (
  <Pill tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Pill>
);

/** One word for where a connection stands, with changes waiting shown before anything else. */
export function standing(c: Connection): { label: string; tone: Tone } {
  if (c.state === 'retired') return { label: 'Retired', tone: '' };
  if (c.state === 'paused') return { label: 'Paused', tone: 'warn' };
  if (c.review.state === 'waiting') return { label: 'Waiting for approval', tone: 'info' };
  if (c.review.state === 'returned') return { label: 'Changes asked for', tone: 'warn' };
  if (c.pending.length) return { label: 'Tools on hold', tone: 'warn' };
  if (c.state === 'draft') return { label: 'Draft', tone: '' };
  const approval = approvalStatus(c);
  if (approval === 'changed') return { label: 'Changed since approval', tone: 'warn' };
  if (approval === 'expired') return { label: 'Review overdue', tone: 'stop' };
  if (awaitsAdmin(c)) return { label: 'Needs an admin', tone: 'warn' };
  return c.state === 'live' ? { label: 'Live', tone: 'ok' } : { label: 'Approved', tone: 'info' };
}

export function Standing({ connection }: { connection: Connection }) {
  const { label, tone } = standing(connection);
  return <Pill tone={tone}>{label}</Pill>;
}

/** A connection's name. What sets it apart, in brackets, is smaller, so the system itself stands out. */
export function Name({ of }: { of: string }) {
  const { system, note } = nameParts(of);
  if (!note) return of;
  return (
    <>
      {system} <small className="aside">({note})</small>
    </>
  );
}

const PATH_ICON: Record<PathId, typeof Globe24Regular> = {
  direct: Globe24Regular,
  gateway: Router24Regular,
  registered: CheckmarkStarburst24Regular,
  managed: Cloud24Regular,
  extended: ShieldLock24Regular,
};
/** A path's sign, with the number that people know it by. */
export function PathTile({ path, size = '' }: { path: PathId; size?: 's' | 'xs' | '' }) {
  const Icon = PATH_ICON[path];
  const px = size === 'xs' ? 15 : size === 's' ? 19 : 24;
  return (
    <span className={`tile ${path} ${size}`} title={`${numberOf(path)}. ${PATH_FACTS[path].title}`}>
      <Icon style={{ width: px, height: px }} />
      <i className="tile-number">{numberOf(path)}</i>
    </span>
  );
}

export const Tile = ({
  tone = 'plain',
  size = '',
  children,
}: {
  tone?: string;
  size?: 's' | 'xs' | '';
  children: ReactNode;
}) => (
  <span className={`tile ${tone} ${size}`} aria-hidden="true">
    {children}
  </span>
);

const NOTE_ICON = {
  ok: CheckmarkCircle20Filled,
  warn: Warning20Filled,
  stop: ErrorCircle20Filled,
  info: Info20Regular,
  '': Info20Regular,
};
export function Note({ tone = 'info', children, style }: { tone?: Tone; children: ReactNode; style?: CSSProperties }) {
  const Icon = NOTE_ICON[tone];
  return (
    <div className={`note ${tone}`} style={style}>
      <Icon />
      <div className="grow">{children}</div>
    </div>
  );
}

export function LevelIcon({ level }: { level: Check['level'] }) {
  if (level === 'ok') return <CheckmarkCircle20Filled color="#1f8a4d" aria-label="Pass" />;
  if (level === 'info') return <Info20Filled color="var(--link)" aria-label="Good to know" />;
  if (level === 'warn') return <Warning20Filled color="#b86e00" aria-label="Note" />;
  return <ErrorCircle20Filled color="var(--stop)" aria-label="Must fix" />;
}

interface Option<T extends string> {
  id: T;
  label: ReactNode;
  count?: number;
}

/** Switches between views (tabs) or picks one value (a radio group). Arrow keys move between options. */
export function Tabs<T extends string>({
  label,
  options,
  value,
  onChange,
  fit = false,
  pick = false,
}: {
  label: string;
  options: readonly Option<T>[];
  /** Null while nobody has chosen yet. */
  value: T | null;
  onChange: (id: T) => void;
  fit?: boolean;
  pick?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const reach = options.some((o) => o.id === value) ? value : options[0]?.id;
  const move = (step: number) => {
    const index = options.findIndex((o) => o.id === reach);
    const next = options[(index + step + options.length) % options.length];
    if (!next) return;
    onChange(next.id);
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus());
  };
  return (
    <div
      ref={ref}
      className={`tabs ${fit ? 'fit' : ''}`}
      role={pick ? 'radiogroup' : 'tablist'}
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') move(1);
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') move(-1);
        else return;
        e.preventDefault();
      }}
    >
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role={pick ? 'radio' : 'tab'}
          {...(pick ? { 'aria-checked': o.id === value } : { 'aria-selected': o.id === value })}
          tabIndex={o.id === reach ? 0 : -1}
          onClick={() => onChange(o.id)}
        >
          {o.label}
          {o.count ? <span className="count">{o.count.toLocaleString()}</span> : null}
        </button>
      ))}
    </div>
  );
}

export const Switch = ({
  on,
  onChange,
  label,
  disabled,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  label: string;
  disabled?: boolean;
}) => (
  <button
    type="button"
    className="switch"
    role="switch"
    aria-checked={on}
    aria-label={label}
    disabled={disabled}
    onClick={() => onChange(!on)}
  />
);

export function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint ? <span className="small muted">{hint}</span> : null}
    </label>
  );
}

export function Empty({
  icon,
  title,
  children,
  action,
}: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty rise">
      {icon ? <Tile>{icon}</Tile> : null}
      <h2>{title}</h2>
      {children ? <p className="muted">{children}</p> : null}
      {action}
    </div>
  );
}

export const Loading = ({ label = 'Loading' }: { label?: ReactNode }) => (
  <div className="empty" role="status">
    <span className="spin" />
    <span className="small muted">{label}</span>
  </div>
);

export function Dialog({
  title,
  onClose,
  children,
  foot,
  wide = false,
  wider = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  foot?: ReactNode;
  wide?: boolean;
  wider?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(hold, []);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const find = (what: string) => ref.current?.querySelector<HTMLElement>(what);
    // In a list of choices, the chosen one is where the keyboard belongs.
    const first =
      find('[role="radio"][aria-checked="true"]') ??
      find(':is(input, textarea, select, .dialog-body button, .foot button):not(:disabled)');
    (first ?? ref.current)?.focus();
    return () => before?.focus();
  }, []);
  const trap = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') onClose();
    if (e.key !== 'Tab' || !ref.current) return;
    const items = [
      ...ref.current.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input, textarea, select, a[href], [tabindex="0"]',
      ),
    ];
    const edge = e.shiftKey ? items[0] : items.at(-1);
    if (document.activeElement === edge) {
      e.preventDefault();
      (e.shiftKey ? items.at(-1) : items[0])?.focus();
    }
  };
  return (
    <div className="veil" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        className={`dialog ${wider ? 'wider' : wide ? 'wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        tabIndex={-1}
        onKeyDown={trap}
      >
        <div className="row">
          <h2 id={id} className="grow">
            {title}
          </h2>
          <Button kind="quiet" size="icon" aria-label="Close" onClick={onClose} icon={<Dismiss20Regular />} />
        </div>
        <div className="dialog-body stack">{children}</div>
        {foot ? <div className="foot">{foot}</div> : null}
      </div>
    </div>
  );
}

/**
 * Shows what a page can do without only where it has room. Such a part says with `data-spare` how much it matters: the
 * higher the number, the sooner it gets the room. This measures the result, because no rule about window sizes can know
 * how long the words are. With `boxes`, it does so for several boxes side by side, which then all leave out the same.
 */
export function useSpare<E extends HTMLElement>(boxes = '') {
  const ref = useRef<E>(null);
  const arrange = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const parts = [...el.querySelectorAll<HTMLElement>('[data-spare]')];
    const measured = boxes ? [...el.querySelectorAll(boxes)] : [el];
    /** Whether everything ends above the margin at the bottom. What the styles hide takes no room. */
    const fits = (box: Element) => {
      const end = box.getBoundingClientRect().bottom - parseFloat(getComputedStyle(box).paddingBottom);
      return [...box.children]
        .map((child) => child.getBoundingClientRect())
        .every(({ height, bottom }) => !height || bottom <= end + 1);
    };
    const show = (some: HTMLElement[], on: boolean) => some.forEach((part) => (part.hidden = !on));
    show(parts, false);
    for (const turn of [...new Set(parts.map((p) => p.dataset.spare!))].sort().reverse()) {
      const some = parts.filter((p) => p.dataset.spare === turn);
      show(some, true);
      if (!measured.every(fits)) show(some, false);
    }
  }, [boxes]);
  // After every change of what is in it, and of its size
  useLayoutEffect(arrange);
  useEffect(() => {
    if (!ref.current) return;
    let next = 0;
    // Text whose size depends on the room around it takes up to two frames to get its new height.
    const settle = (frames: number) => {
      arrange();
      cancelAnimationFrame(next);
      if (frames) next = requestAnimationFrame(() => settle(frames - 1));
    };
    const observer = new ResizeObserver(() => settle(3));
    observer.observe(ref.current);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(next);
    };
  }, [arrange]);
  return ref;
}

/** Something that opens over the page, and closes with Escape or a click anywhere else. */
export function useSheet<E extends HTMLElement>() {
  const [open, setOpen] = useState(false);
  const ref = useRef<E>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  return [ref, open, setOpen] as const;
}

/** A button that opens a short list of further actions. */
export function Menu({
  label,
  text,
  icon = <MoreHorizontal20Regular />,
  children,
}: {
  label: string;
  /** What the button says. Without it, there is only the sign. */
  text?: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  const [ref, open, setOpen] = useSheet<HTMLDivElement>();
  return (
    <div className="menu" ref={ref}>
      <Button
        kind="quiet"
        size={text ? '' : 'icon'}
        aria-label={label}
        title={label}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        icon={text ? undefined : icon}
      >
        {text ? (
          <>
            {text} {icon}
          </>
        ) : null}
      </Button>
      {open ? (
        <div className="sheet" onClick={() => setOpen(false)}>
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** Width and height of an element, kept up to date. */
export function useSize<E extends HTMLElement>() {
  const [size, setSize] = useState({ width: 0, height: 0 });
  // Runs whenever the element appears, which can be long after the component did.
  const ref = useCallback((element: E | null) => {
    if (!element) return;
    const read = () => {
      const style = getComputedStyle(element);
      const width = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const height = element.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      setSize((s) => (Math.abs(s.width - width) < 1 && Math.abs(s.height - height) < 1 ? s : { width, height }));
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

interface PagedProps<T> {
  items: T[];
  /** Height of one item in pixels. */
  height: number;
  /** Narrowest useful item. More columns appear when there is room. */
  minWidth?: number;
  maxColumns?: number;
  gap?: number;
  /** Lets items grow to fill the space, up to this height. */
  stretch?: number;
  keyOf: (item: T) => Key;
  render: (item: T, index: number) => ReactNode;
  empty?: ReactNode;
  label: string;
  className?: string;
  /** Brings the page that holds this item into view. */
  show?: Key | null;
}

/**
 * A list that never scrolls. It works out how many items fit, and splits the rest into pages that people turn with
 * the arrows, the dots, the keyboard or the mouse wheel.
 */
export function Paged<T>({
  items,
  height,
  minWidth = 0,
  maxColumns = 1,
  gap = 10,
  stretch,
  keyOf,
  render,
  empty,
  label,
  className = '',
  show,
}: PagedProps<T>) {
  // Measured on the outside, so showing or hiding the pager never changes the measurement.
  const [ref, size] = useSize<HTMLDivElement>();
  const [page, setPage] = useState(0);
  const turned = useRef(0);
  const roomForPager = 38;
  const columns = minWidth ? Math.max(1, Math.min(maxColumns, Math.floor((size.width + gap) / (minWidth + gap)))) : 1;
  const rowsIn = (space: number) => Math.max(1, Math.floor((space + gap) / (height + gap)));
  const fitsAll = items.length <= rowsIn(size.height) * columns;
  const space = fitsAll ? size.height : size.height - roomForPager;
  const perPage = rowsIn(space) * columns;
  const pages = Math.max(1, Math.ceil(items.length / perPage));
  const at = Math.min(page, pages - 1);
  const shown = items.slice(at * perPage, (at + 1) * perPage);

  const wanted = show === undefined || show === null ? -1 : items.findIndex((i) => keyOf(i) === show);
  useEffect(() => {
    if (wanted >= 0) setPage(Math.floor(wanted / perPage));
  }, [wanted, perPage]);

  const go = (to: number) => setPage(Math.max(0, Math.min(pages - 1, to)));
  if (!items.length && empty) return <>{empty}</>;
  const usedRows = Math.max(1, Math.ceil(shown.length / columns));
  const tall = stretch ? Math.min(stretch, (space - gap * (usedRows - 1)) / usedRows) : height;

  return (
    <div
      ref={ref}
      className={`paged ${className}`}
      role="group"
      aria-label={label}
      onKeyDown={(e) => {
        if (
          pages < 2 ||
          (e.target as HTMLElement).closest('input, textarea, select, [role="tablist"], [role="radiogroup"]')
        )
          return;
        if (e.key === 'PageDown') go(at + 1);
        else if (e.key === 'PageUp') go(at - 1);
        else return;
        e.preventDefault();
      }}
      onWheel={(e) => {
        if (pages < 2 || Math.abs(e.deltaY) < 12 || Date.now() - turned.current < 350) return;
        turned.current = Date.now();
        go(at + Math.sign(e.deltaY));
      }}
    >
      <div className="window">
        <div
          key={at}
          className="rise"
          style={{
            display: 'grid',
            gap,
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            gridAutoRows: `${Math.max(height, Math.floor(tall))}px`,
          }}
        >
          {size.height
            ? shown.map((item, i) => (
                <div key={keyOf(item)} style={{ display: 'grid', minWidth: 0 }}>
                  {render(item, at * perPage + i)}
                </div>
              ))
            : null}
        </div>
      </div>
      {pages > 1 ? <Pager page={at} pages={pages} go={go} label={label} /> : null}
    </div>
  );
}

/** Turns the pages of a list. */
export const Pager = ({
  page,
  pages,
  go,
  label,
  most = 8,
}: {
  page: number;
  pages: number;
  go: (to: number) => void;
  label: string;
  /** For how many pages there is room to give each one a dot. */
  most?: number;
}) => (
  <nav className="pager" aria-label={`Pages of ${label.toLowerCase()}`}>
    <button type="button" aria-label="Previous page" disabled={page === 0} onClick={() => go(page - 1)}>
      <ChevronLeft20Regular />
    </button>
    {pages <= most ? (
      Array.from({ length: pages }, (_, i) => (
        <button
          key={i}
          type="button"
          className="dot"
          aria-label={`Page ${i + 1}`}
          aria-current={i === page}
          onClick={() => go(i)}
        />
      ))
    ) : (
      <span className="small muted" style={{ padding: '0 8px' }}>
        {page + 1} of {pages}
      </span>
    )}
    <button type="button" aria-label="Next page" disabled={page === pages - 1} onClick={() => go(page + 1)}>
      <ChevronRight20Regular />
    </button>
  </nav>
);
