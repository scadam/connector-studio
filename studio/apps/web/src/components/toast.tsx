import { CheckmarkCircle20Filled, Dismiss20Regular, ErrorCircle20Filled, Info20Regular } from '@fluentui/react-icons';
import { useSyncExternalStore } from 'react';

type Kind = 'ok' | 'stop' | 'info';
interface Toast {
  id: number;
  kind: Kind;
  message: string;
  more?: More;
}
/** Where somebody goes from a message. */
interface More {
  label: string;
  go: () => void;
}

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const change = (next: Toast[]) => {
  toasts = next;
  listeners.forEach((l) => l());
};
const dismiss = (id: number) => change(toasts.filter((t) => t.id !== id));

export function toast(kind: Kind, message: string, more?: More): void {
  const id = nextId++;
  change([...toasts.filter((t) => t.message !== message).slice(-2), { id, kind, message, ...(more ? { more } : {}) }]);
  setTimeout(() => dismiss(id), kind === 'stop' || more ? 12_000 : 5000);
}

const ICON = { ok: CheckmarkCircle20Filled, stop: ErrorCircle20Filled, info: Info20Regular };
const COLOR = { ok: '#6fe0a0', stop: '#ffa3a3', info: '#9fd0ff' };

export function Toasts() {
  const list = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => toasts,
  );
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => {
        const Icon = ICON[t.kind];
        return (
          <div key={t.id} className="toast rise">
            <Icon color={COLOR[t.kind]} style={{ flex: 'none' }} />
            <span>
              {t.message}{' '}
              {t.more ? (
                <button
                  type="button"
                  className="more"
                  onClick={() => {
                    dismiss(t.id);
                    t.more!.go();
                  }}
                >
                  {t.more.label}
                </button>
              ) : null}
            </span>
            <button type="button" className="end" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
              <Dismiss20Regular />
            </button>
          </div>
        );
      })}
    </div>
  );
}
