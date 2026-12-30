import { blocksOf, type Span } from '@studio/core';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Pager, useSize } from './ui.tsx';

const GAP = 32;

/** Long text that never scrolls. It flows into columns as wide as the box, and people turn them like pages. */
export function Flowing({
  label,
  className = '',
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  // Measured on the outside, like a list, so the pager never changes the measurement.
  const [ref, { width, height }] = useSize<HTMLDivElement>();
  const inner = useRef<HTMLDivElement>(null);
  const turned = useRef(0);
  const [pages, setPages] = useState(1);
  const [page, setPage] = useState(0);
  const measure = useCallback(() => {
    if (inner.current && width) setPages(Math.max(1, Math.round((inner.current.scrollWidth + GAP) / (width + GAP))));
  }, [width]);
  useLayoutEffect(measure);
  // Without motion, a new height still takes a moment to arrive.
  useEffect(() => {
    const observer = new ResizeObserver(measure);
    if (inner.current) observer.observe(inner.current);
    return () => observer.disconnect();
  }, [measure]);
  const at = Math.min(page, pages - 1);
  const go = (to: number) => setPage(Math.max(0, Math.min(pages - 1, to)));
  return (
    <div
      ref={ref}
      className={`flowing ${className}`}
      role="group"
      aria-label={label}
      onWheel={(e) => {
        if (pages < 2 || Math.abs(e.deltaY) < 12 || Date.now() - turned.current < 350) return;
        turned.current = Date.now();
        go(at + Math.sign(e.deltaY));
      }}
    >
      <div className="flowing-window" style={{ height: pages > 1 ? height - 34 : height }}>
        <div
          ref={inner}
          className="flowing-text"
          style={{ columnWidth: width || undefined, columnGap: GAP, translate: `${-at * (width + GAP)}px` }}
        >
          {children}
        </div>
      </div>
      {pages > 1 ? (
        <Pager page={at} pages={pages} go={go} label={label} most={Math.min(8, Math.floor((width - 70) / 30))} />
      ) : null}
    </div>
  );
}

/** A line of an answer, with its weight and its links. */
export const Words = ({ of }: { of: Span[] }) =>
  of.map((s, i) =>
    s.as === 'strong' ? (
      <strong key={i}>{s.text}</strong>
    ) : s.as === 'code' ? (
      <code key={i}>{s.text}</code>
    ) : s.as === 'link' ? (
      <a key={i} href={s.url} target="_blank" rel="noreferrer">
        {s.text}
      </a>
    ) : (
      s.text
    ),
  );

/** An answer of Copilot, the way Copilot shows it. */
export const Prose = ({ text }: { text: string }) =>
  blocksOf(text).map((b, i) =>
    b.kind === 'heading' ? (
      <h3 key={i}>
        <Words of={b.spans} />
      </h3>
    ) : b.kind === 'list' ? (
      b.ordered ? (
        <ol key={i}>
          {b.items.map((item, k) => (
            <li key={k}>
              <Words of={item} />
            </li>
          ))}
        </ol>
      ) : (
        <ul key={i}>
          {b.items.map((item, k) => (
            <li key={k}>
              <Words of={item} />
            </li>
          ))}
        </ul>
      )
    ) : b.kind === 'table' ? (
      <table key={i}>
        <thead>
          <tr>
            {b.head.map((cell, k) => (
              <th key={k}>
                <Words of={cell} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {b.rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, k) => (
                <td key={k}>
                  <Words of={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    ) : b.kind === 'code' ? (
      <pre key={i}>{b.text}</pre>
    ) : (
      <p key={i}>
        <Words of={b.spans} />
      </p>
    ),
  );
