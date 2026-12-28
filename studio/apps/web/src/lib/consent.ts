import type { Config } from './api.ts';

/**
 * Opens Microsoft Entra's own consent page for each app that has to use a system, one after the other in the same
 * window. An administrator agrees there for everyone, so nobody else is asked.
 */
export function askForConsent(config: Config, apps: string[], scope: string): Promise<boolean> {
  const pageFor = (app: string, last: boolean) =>
    `https://login.microsoftonline.com/${config.tenantId}/v2.0/adminconsent?${new URLSearchParams({
      client_id: app,
      scope,
      redirect_uri: `${location.origin}/consent.html`,
      state: last ? 'last' : 'more',
    })}`;
  const left = [...apps];
  const page = () => pageFor(left.shift()!, left.length === 0);
  const popup = window.open(page(), 'consent', 'width=560,height=720');
  if (!popup) return Promise.resolve(false);
  return new Promise((resolve) => {
    const listen = (e: MessageEvent) => {
      if (e.origin !== location.origin || (e.data as { type?: string })?.type !== 'consent') return;
      const { ok } = e.data as { ok: boolean };
      if (ok && left.length) {
        popup.location.href = page();
        return;
      }
      window.removeEventListener('message', listen);
      popup.close();
      resolve(ok);
    };
    window.addEventListener('message', listen);
  });
}
