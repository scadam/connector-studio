import { randomUUID } from 'node:crypto';
import { askMessage, type CopilotRun, readRun, resumeMessage, type Waiting, WORK_IQ } from '@studio/core';
import { Problem } from '../problem.ts';

/** The Studio's own address allows four minutes for an answer. */
const PATIENCE = 220_000;

/** Asks Copilot in the name of the person whose token this is. */
export class WorkIq {
  private readonly token: string;
  constructor(token: string) {
    this.token = token;
  }

  ask(question: string, place: { offset: number; zone: string }): Promise<CopilotRun> {
    return this.send(askMessage(question, randomUUID(), place), question);
  }

  resume(run: Waiting, answer: { allow?: boolean; words?: string }): Promise<CopilotRun> {
    return this.send(resumeMessage(run, randomUUID(), answer), run.question);
  }

  /** Whether Copilot would answer this person. It says who it is, and nobody asks anything. */
  async greet(): Promise<void> {
    await this.request('GET', '.well-known/agent-card.json');
  }

  private async send(params: unknown, question: string): Promise<CopilotRun> {
    const at = new Date().toISOString();
    const since = Date.now();
    const body = await this.request('POST', '', { jsonrpc: '2.0', id: randomUUID(), method: 'SendMessage', params });
    return readRun(body, { question, at, ms: Date.now() - since });
  }

  private async request(method: string, path: string, body?: unknown): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(`${WORK_IQ.url}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.token}`,
          'a2a-version': '1.0',
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(PATIENCE),
      });
    } catch (error) {
      const late = error instanceof Error && error.name === 'TimeoutError';
      throw new Problem(
        504,
        'copilot_late',
        late
          ? 'Copilot took too long for this one. Ask something smaller.'
          : "Copilot can't be reached right now. Try again in a minute.",
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new Problem(
        403,
        'copilot_access',
        "Copilot doesn't answer the Studio for you. You need a license for Microsoft 365 Copilot, and new access takes up to half an hour.",
      );
    }
    if (response.status === 429)
      throw new Problem(429, 'copilot_busy', 'Copilot is busy. Wait a minute, then ask again.');
    if (!response.ok) throw new Problem(502, 'copilot', `Copilot didn't answer: HTTP ${response.status}.`);
    return response.json();
  }
}
