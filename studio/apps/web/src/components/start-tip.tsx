import { Copy20Regular } from '@fluentui/react-icons';
import { type ReactNode, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../lib/api.ts';
import { useQuery } from '../lib/query.ts';
import { CODE } from '../lib/studio.ts';
import { toast } from './toast.tsx';
import { Button } from './ui.tsx';

/** Whether a PC asked for WIQD's work in the last minute and a half, so its Start-Studio window is open. */
export const isOpen = (pc: { seenAt: string } | null | undefined): boolean =>
  Boolean(pc && Date.now() - Date.parse(pc.seenAt) < 90_000);

/** Shows how to open the Start-Studio window. On this person's own PC, it knows where the file is. */
export function StartTip({ children = 'How to open it' }: { children?: ReactNode }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const pc = useQuery('overview', api.overview).data?.pc;
  const windows = !pc?.start.startsWith('/');
  /** With quotation marks, because a folder may have a space in its name. */
  const command = pc ? (windows ? `"${pc.start}"` : `'${pc.start}'`) : '';

  /** Next to the words that opened it, wherever there is room. */
  const place = () => {
    const from = button.current!.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height, style } = card.current!;
    const below = from.bottom + 8;
    const top = below + height < window.innerHeight - 12 ? below : from.top - height - 8;
    style.left = `${Math.max(12, Math.min(from.left, window.innerWidth - width - 12))}px`;
    style.top = `${Math.max(12, top)}px`;
    style.opacity = '1';
  };
  return (
    <>
      <button ref={button} type="button" className="textual" popoverTarget={id}>
        {children}
      </button>
      {createPortal(
        <div
          ref={card}
          id={id}
          popover="auto"
          className="tip"
          role="dialog"
          aria-label="How to open the Start-Studio window"
          onToggle={(e) => (e.newState === 'open' ? place() : (card.current!.style.opacity = ''))}
          // The page below may close something of its own on Escape.
          onKeyDown={(e) => e.key === 'Escape' && e.stopPropagation()}
        >
          <h3>Open the Start-Studio window</h3>
          <ol className="guide">
            {pc && windows ? (
              <li>
                <i>1</i>
                <span>
                  On <b>{pc.machine}</b>, press <kbd>Windows</kbd> + <kbd>R</kbd>.
                </span>
              </li>
            ) : pc ? (
              <li>
                <i>1</i>
                <span>
                  On <b>{pc.machine}</b>, open Terminal.
                </span>
              </li>
            ) : (
              <li>
                <i>1</i>
                <span>On the PC that set up this Studio, open the folder with its code.</span>
              </li>
            )}
            {pc ? (
              <li>
                <i>2</i>
                <span className="grow">
                  Paste this, and press <kbd>Enter</kbd>:
                  <span className="row tip-command">
                    <code className="mono clip" title={command}>
                      {command}
                    </code>
                    <Button
                      kind="quiet"
                      size="icon"
                      aria-label="Copy the command"
                      title="Copy the command"
                      icon={<Copy20Regular />}
                      onClick={() => void navigator.clipboard.writeText(command).then(() => toast('ok', 'Copied.'))}
                    />
                  </span>
                </span>
              </li>
            ) : (
              <li>
                <i>2</i>
                <span>
                  Open <b>Start-Studio</b> there. On a Mac or Linux, run <code className="mono">./start-studio.sh</code>{' '}
                  in Terminal.
                </span>
              </li>
            )}
            <li>
              <i>3</i>
              <span>Keep it open. Work that waits for it starts by itself.</span>
            </li>
          </ol>
          <p className="small muted">
            It works with your own sign-in, and with WIQD, Microsoft's tool for plugins. On another PC,{' '}
            <a href={CODE} target="_blank" rel="noreferrer">
              get the code
            </a>{' '}
            first.
          </p>
        </div>,
        document.body,
      )}
    </>
  );
}
