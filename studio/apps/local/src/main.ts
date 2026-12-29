import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { HOME, load, save } from './home.ts';
import { stopSample } from './sample.ts';
import { serve } from './server.ts';
import { Setup } from './setup.ts';
import { openBrowser } from './tools.ts';

const RUNNING = 'running.json';

/** Starting setup twice shows the page that is already open, instead of running everything twice. */
async function alreadyRunning(): Promise<string> {
  const { url, secret } = load(RUNNING, { url: '', secret: '' });
  if (!url) return '';
  try {
    const response = await fetch(`${url}/api/state`, {
      headers: { 'x-setup-secret': secret },
      signal: AbortSignal.timeout(2000),
    });
    return response.ok ? `${url}/#${secret}` : '';
  } catch {
    return '';
  }
}

const open = await alreadyRunning();
if (open) {
  console.log('\n  Setup is already open. Showing it in your browser.\n');
  openBrowser(open);
} else {
  const setup = new Setup();
  const { port, secret, server } = await serve(setup, 8377);
  const url = `http://127.0.0.1:${port}`;
  save(RUNNING, { url, secret });
  void setup.check();

  console.log(`
  Copilot Connector Studio

  Setup is open in your browser. If it isn't, use this address:
  ${url}/#${secret}

  Keep this window open. It does the work on this PC.
  Close it, or press Ctrl+C, when you're done.
`);
  openBrowser(`${url}/#${secret}`);

  const stop = () => {
    stopSample();
    rmSync(join(HOME, RUNNING), { force: true });
    server.close();
    process.exit(0);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
