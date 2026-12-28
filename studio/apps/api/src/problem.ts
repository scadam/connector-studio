/** An error that is safe to show to the person using the Studio. */
export class Problem extends Error {
  readonly status: number;
  readonly code: string;
  readonly extra: Record<string, unknown>;
  constructor(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.name = 'Problem';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const notFound = (what: string) => new Problem(404, 'not_found', `${what} no longer exists.`);
export const forbidden = (message: string) => new Problem(403, 'forbidden', message);
export const conflict = (message: string) => new Problem(409, 'conflict', message);
export const invalid = (message: string) => new Problem(400, 'invalid', message);
