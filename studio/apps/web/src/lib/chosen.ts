/*
 * Which workspace this browser looks at. It is only about what somebody sees, so it stays here and isn't in the Studio's
 * data. A link such as `/?workspace=<id>` chooses one for a colleague.
 */

const KEY = 'studio.workspace';
const ID = /^[0-9a-f-]{36}$/;

function start(): string {
  const url = new URL(location.href);
  const wanted = url.searchParams.get('workspace') ?? '';
  if (!ID.test(wanted)) return read();
  url.searchParams.delete('workspace');
  history.replaceState(null, '', url);
  write(wanted);
  return wanted;
}

function read(): string {
  try {
    return localStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}

function write(id: string): void {
  try {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
  } catch {
    // Without storage, the choice lasts as long as this window.
  }
}

let current = start();
const listeners = new Set<() => void>();

/** The ID of the chosen workspace. Empty while somebody looks at everything. */
export const chosen = (): string => current;

export function choose(id: string): void {
  current = id;
  write(id);
  listeners.forEach((l) => l());
}

export const onChosen = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
