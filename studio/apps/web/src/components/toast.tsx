import { CheckmarkCircle20Filled, Dismiss20Regular, ErrorCircle20Filled, Info20Regular } from '@fluentui/react-icons';
import { useSyncExternalStore } from 'react';

type Kind = 'ok' | 'stop' | 'info';
interface Toast {
  id: number;
  kind: Kind;
  message: string;
}

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const change = (next: Toast[]) => {
  toasts = next;
  listeners.forEach((l) => l());
};
const dismiss = (id: number) => change(toasts.filter((t) => t.id !== id));

export function toast(kind: Kind, message: string): void {
  const id = nextId++;
  change([...toasts.filter((t) => t.message !== message).slice(-2), { id, kind, message }]);
  setTimeout(() => dismiss(id), kind === 'stop' ? 12_000 : 5000);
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
            <span>{t.message}</span>
            <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
              <Dismiss20Regular />
            </button>
          </div>
        );
      })}
    </div>
  );
}
