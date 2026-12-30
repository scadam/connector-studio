import type { Connection } from '@studio/core';
import { useEffect, useState } from 'react';
import { toast } from '../components/toast.tsx';
import { api } from './api.ts';
import { reload, useAction, useQuery } from './query.ts';

/** Runs Microsoft's network test, which starts where a tool call would, and says when it is done. */
export function useNetworkTest(c: Connection): { start: () => void; running: boolean } {
  const [id, setId] = useState('');
  const job = useQuery(id ? 'jobs' : null, api.jobs, 2500).data?.find((j) => j.id === id);
  useEffect(() => {
    if (!job?.finishedAt) return;
    setId('');
    reload(`connection-${c.id}`, `facts-${c.id}`);
    if (job.state === 'succeeded') toast('ok', "Cowork's environment reached the system.");
    else toast('stop', job.error || 'The test stopped.');
  }, [job?.finishedAt, job?.state, job?.error, c.id]);
  const [start, starting] = useAction(async () => setId((await api.testNetwork(c.id)).id));
  return { start: () => void start(), running: starting || id !== '' };
}
