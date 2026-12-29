import type { Visit } from '@studio/core';
import { api } from './api.ts';

/**
 * Lets a person sign in on a supplier's own page, in a window of its own, and waits until the supplier sends them back.
 * Returns nothing when they give up. Nobody can tell from here whether that window is still open.
 */
export async function signInAt(
  url: string,
  own: Pick<Visit, 'clientId' | 'clientSecret'>,
  signal: AbortSignal,
): Promise<Visit | null> {
  // Browsers only allow a new window right after a click, so it opens before its address is known.
  const popup = window.open('', 'supplier', 'width=580,height=760');
  if (!popup) throw new Error('Your browser blocked the window for the sign-in. Allow it, then try again.');
  const channel = new BroadcastChannel('signed-in');
  try {
    const { address, state, ...visit } = await api.startVisit(url, own);
    popup.location.href = address;
    const code = await new Promise<string>((resolve, reject) => {
      signal.addEventListener('abort', () => resolve(''));
      channel.onmessage = ({ data }: MessageEvent<Record<string, string>>) => {
        if (data.state !== state) return;
        if (data.code) resolve(data.code);
        else reject(new Error(`The supplier refused: ${data.error_description || data.error}`));
      };
    });
    return code ? { ...visit, code } : null;
  } finally {
    channel.close();
    popup.close();
  }
}
