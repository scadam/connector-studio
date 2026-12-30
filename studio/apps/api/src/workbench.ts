import { randomUUID } from 'node:crypto';
import { type AuditEntry, type Job, type JobKind, type Person, RULE_TEXT, Rules } from '@studio/core';
import type { User } from './auth.ts';
import { conflict } from './problem.ts';
import type { Store, Stored } from './store.ts';

export const person = (user: Person): Person => ({ id: user.id, name: user.name, upn: user.upn });

/** Takes up work that is longer than a request. */
export interface Starter {
  start(user: User, job: Stored<'job'>): void;
}

/** What every part of the Studio shares: the activity log, the organization's rules and the line for longer work. */
export class Workbench {
  /** Whoever does the work. It is there before the first request. */
  starter: Starter | null = null;
  private readonly store: Store;
  constructor(store: Store) {
    this.store = store;
  }

  async record(user: Person, action: string, target: string, targetId = '', detail = ''): Promise<void> {
    const entry: AuditEntry = {
      id: randomUUID(),
      at: new Date().toISOString(),
      who: person(user),
      action,
      target,
      targetId,
      detail: detail.slice(0, 2000),
    };
    await this.store.put('entry', entry);
  }

  /** The latest hundred things that happened to one connection or plugin, however busy the rest of the Studio is. */
  history(id: string): Promise<AuditEntry[]> {
    return this.store.list('entry', { about: id, newestBy: 'at', limit: 100 });
  }

  async rules(): Promise<Rules> {
    const saved = await this.store.get('rules', 'current');
    return Rules.parse(saved ?? {});
  }

  async setRules(user: User, rules: Rules): Promise<Rules> {
    const before = await this.rules();
    await this.store.put('rules', { ...rules, id: 'current' });
    const changed = (on: boolean) =>
      RULE_TEXT.filter(({ id }) => rules[id] !== before[id] && rules[id] === on).map((r) => r.title);
    const [turnedOn, turnedOff] = [changed(true), changed(false)];
    const detail = [
      turnedOn.length ? `Turned on: ${turnedOn.join(', ')}` : '',
      turnedOff.length ? `Turned off: ${turnedOff.join(', ')}` : '',
    ];
    await this.record(user, 'Changed rules', 'Organization rules', '', detail.filter(Boolean).join('. '));
    return rules;
  }

  async queue(user: User, kind: JobKind, subjectId: string, subjectName: string): Promise<Stored<'job'>> {
    const open = (await this.store.list('job')).find(
      (j) => j.subjectId === subjectId && (j.state === 'queued' || j.state === 'running'),
    );
    if (open) throw conflict('The Studio is already working on this.');
    const job: Job = {
      id: randomUUID(),
      kind,
      subjectId,
      subjectName,
      state: 'queued',
      requestedBy: person(user),
      requestedAt: new Date().toISOString(),
      runner: '',
      seenAt: null,
      startedAt: null,
      finishedAt: null,
      steps: [],
      error: '',
    };
    const saved = await this.store.put('job', job);
    this.starter?.start(user, saved);
    return saved;
  }
}
