/*
 * A page that stays open while the Studio gets an update would read new data with old code. So it looks at the version
 * that comes with every answer, and loads again as soon as nobody can lose anything by that.
 */
const LAST = 'renewed';
let own = '';
let late = false;
let held = 0;

/** The version that this page started with. */
export const startedAs = (version: string): void => void (own = version);

/** Called with the version of the Studio that just answered. */
export function answeredBy(version: string | null): void {
  if (!version || !own || version === own) return;
  late = true;
  renew();
}

/** Keeps the page as it is for as long as somebody has something open that isn't saved. Returns what ends that. */
export function hold(): () => void {
  held++;
  return () => {
    held--;
    renew();
  };
}

function renew(): void {
  if (!late) return;
  // One page often replaces another, and the new one may have something to hold as well.
  setTimeout(() => {
    // While an update takes over, both versions answer for a moment. Once a minute is enough.
    const last = Number(sessionStorage.getItem(LAST) ?? 0);
    if (held || Date.now() - last < 60_000) return;
    sessionStorage.setItem(LAST, String(Date.now()));
    location.reload();
  }, 50);
}
