import { buildWorkspace, type Client, type Order, type Task, type Workspace } from '@studio/core';
import { useSyncExternalStore } from 'react';
import { toast } from '../components/toast.tsx';
import { api } from './api.ts';
import { tokenForSystem } from './auth.ts';
import { messageOf, reload } from './query.ts';
import { hold } from './version.ts';

/** The Studio's own API, as the builder needs it. */
export const client: Client = {
  call: (...request) => api.send(...request),
  tokenFor: (scope) => tokenForSystem(scope),
  pause: (ms) => new Promise((r) => setTimeout(r, ms)),
};

export interface Building {
  order: Order;
  tasks: Task[];
  /** Null until there is one. */
  workspace: Workspace | null;
  state: 'running' | 'done' | 'failed';
  error: string;
}

/*
 * One workspace is built at a time. It lives outside of any page, so somebody can close the dialog and look around in
 * the Studio while the systems appear.
 */
let building: Building | null = null;
let watched = 0;
const listeners = new Set<() => void>();
const set = (next: Building | null) => {
  building = next;
  listeners.forEach((l) => l());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useBuilding = (): Building | null => useSyncExternalStore(subscribe, () => building);

/** Somebody has the dialog open, so nothing else has to tell them that it is finished. */
export function watch(): () => void {
  watched++;
  return () => void watched--;
}

export function startBuilding(order: Order): void {
  if (building?.state === 'running') return;
  const now: Building = { order, tasks: [], workspace: null, state: 'running', error: '' };
  set(now);
  const release = hold();
  let finished = 0;
  buildWorkspace(client, order, (tasks, workspace) => {
    Object.assign(now, { tasks, workspace });
    set({ ...now });
    // Each system that is ready shows up on the other pages right away.
    const done = tasks.filter((t) => t.state !== 'waiting' && t.state !== 'running').length;
    if (done !== finished) reload('overview', 'connections', 'plugins');
    finished = done;
  })
    .then(({ tasks, workspace }) => {
      const failed = tasks.some((t) => t.state === 'failed');
      set({ ...now, tasks, workspace, state: 'done' });
      if (!watched) toast(failed ? 'info' : 'ok', `“${workspace.name}” is ready${failed ? ', with a problem.' : '.'}`);
    })
    .catch((error: unknown) => {
      set({ ...now, state: 'failed', error: messageOf(error) });
      if (!watched) toast('stop', `${order.name}: ${messageOf(error)}`);
    })
    .finally(() => {
      release();
      reload('overview', 'connections', 'plugins');
    });
}

export const forgetBuilding = (): void => {
  if (building?.state !== 'running') set(null);
};
