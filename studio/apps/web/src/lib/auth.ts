import {
  createStandardPublicClientApplication,
  InteractionRequiredAuthError,
  type IPublicClientApplication,
} from '@azure/msal-browser';
import type { SignInConfig } from './api.ts';

let client: IPublicClientApplication | null = null;
let scope = '';

/** Setup opens the Studio with the account it used, so people with several accounts don't have to pick. */
function takeAccountHint(): string {
  const hint = new URLSearchParams(location.hash.slice(1)).get('as') ?? '';
  if (hint) history.replaceState(null, '', location.pathname + location.search);
  return /^[^\s@]+@[^\s@]+$/.test(hint) ? hint : '';
}

/** Prepares sign-in and returns false while the browser is on its way to the sign-in page. */
export async function startAuth(config: SignInConfig): Promise<boolean> {
  const loginHint = takeAccountHint();
  if (config.mode === 'sample') return true;
  scope = `api://${config.clientId}/access_as_user`;
  const app = await createStandardPublicClientApplication({
    auth: {
      clientId: config.clientId,
      authority: `https://login.microsoftonline.com/${config.tenantId}`,
      redirectUri: `${location.origin}/`,
    },
    cache: { cacheLocation: 'sessionStorage' },
  });
  client = app;
  const result = await app.handleRedirectPromise();
  const account = result?.account ?? app.getActiveAccount() ?? app.getAllAccounts()[0];
  if (!account) {
    await app.loginRedirect({
      scopes: [scope],
      redirectStartPage: location.href,
      ...(loginHint ? { loginHint } : {}),
    });
    return false;
  }
  app.setActiveAccount(account);
  return true;
}

export async function getToken(): Promise<string> {
  if (!client) return '';
  try {
    return (await client.acquireTokenSilent({ scopes: [scope] })).accessToken;
  } catch (error) {
    if (!(error instanceof InteractionRequiredAuthError)) throw error;
    await client.acquireTokenRedirect({ scopes: [scope], redirectStartPage: location.href });
    return new Promise(() => undefined);
  }
}

/** The organization asked for a stronger sign-in, for example a second factor. */
export async function signInAgain(claims: string): Promise<void> {
  await client?.acquireTokenPopup({ scopes: [scope], claims });
}

/**
 * A short-lived token for a protected system, so the Studio can list its tools or show a demo's records. It is used once
 * and never stored. Quiet means that no window opens. It fails instead when the person has to sign in.
 */
export async function tokenForSystem(systemScope: string, quiet = false): Promise<string> {
  if (!client) return 'sample';
  const request = { scopes: [systemScope] };
  try {
    return (await client.acquireTokenSilent(request)).accessToken;
  } catch {
    if (quiet) throw new Error('It wants to know who you are, because it shows each person their own records.');
    return (await client.acquireTokenPopup(request)).accessToken;
  }
}

export const signOut = () => client?.logoutRedirect();
