import type { Connection } from '@studio/core';
import { expect, it } from 'vitest';
import type { User } from '../src/auth.ts';
import { sampleCloud, sampleConnections } from '../src/sample.ts';

const user = { id: 'u', name: 'Adele Vance' } as User;
const [main] = sampleConnections() as [Connection];

it('logs a made-up call the way it ended, newest first', async () => {
  const cloud = sampleCloud();
  const send = (tool: string, args = {}) => cloud.call(user, main, tool, args);
  const before = (await cloud.activity(user, 24)).totals.filter((t) => t.cause).length;
  expect((await send('get_leave_balance', { note: 'password' })).outcome).toBe('stopped');
  expect((await send('export_accounts')).outcome).toBe('stopped');
  expect((await send('get_leave_balance')).outcome).toBe('ok');

  const { latest, totals } = await cloud.activity(user, 24);
  const times = latest.map((x) => x.at);
  expect(times).toEqual([...times].sort().reverse());
  expect(latest.slice(0, 3).map((x) => [x.outcome, x.cause, x.stages.at(-1)?.id])).toEqual([
    ['ok', '', 'after'],
    ['stopped', 'unapproved', 'gateway'],
    ['stopped', 'content', 'before'],
  ]);
  expect(totals.filter((t) => t.cause)).toHaveLength(before + 2);
});

it('shows no calls on a connection that somebody just made', async () => {
  const cloud = sampleCloud();
  const joined = sampleConnections().find((c) => c.path === 'extended')!;
  expect(await cloud.arrivals(user, joined)).not.toEqual([]);
  expect(await cloud.arrivals(user, { ...joined, id: 'new' })).toEqual([]);
});
