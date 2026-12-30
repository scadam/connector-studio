import { Microsoft } from '@studio/microsoft';
import type { Auth, User } from '../auth.ts';

/**
 * Microsoft's services as the person who asked for the work. The Studio exchanges that person's own sign-in for a token
 * that lasts about an hour, so nothing can happen here that the person may not do, and nothing is kept.
 */
export class AsPerson extends Microsoft {
  private readonly auth: Auth;
  readonly user: User;

  constructor(auth: Auth, user: User) {
    super();
    this.auth = auth;
    this.user = user;
  }

  token(scope: string): Promise<string> {
    return this.auth.tokenFor(this.user, scope);
  }
}
