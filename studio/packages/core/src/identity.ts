import { type ConnectionInput, isOwnGateway } from './model.ts';

/** Who the business system sees when a tool runs. */
export interface Identity {
  who: 'person' | 'shared' | 'nobody';
  label: string;
  detail: string;
}

export function identityOf({ path, signIn }: Pick<ConnectionInput, 'path' | 'signIn'>): Identity {
  if (signIn.kind === 'none') {
    return { who: 'nobody', label: 'No identity', detail: 'The system answers anyone, so it is not told who asked.' };
  }
  if (isOwnGateway(path) && signIn.kind !== 'entra') {
    return {
      who: 'shared',
      label: 'One shared account',
      detail: 'The gateway signs in for everyone. Its own log records who asked; the system only sees the gateway.',
    };
  }
  return {
    who: 'person',
    label: 'The person who asked',
    detail: "The system sees that person and applies that person's own permissions.",
  };
}
