import { rmSync } from 'node:fs';
import { afterAll, expect, it, vi } from 'vitest';

// Setup keeps a log and the choices in a folder of its own. This one is for the test only.
const home = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  return (process.env.STUDIO_SETUP_HOME = mkdtempSync(join(tmpdir(), 'connector-studio-test-')));
});
const { Setup } = await import('../src/setup.ts');

afterAll(() => rmSync(home, { recursive: true, force: true }));

it('changes nothing at all when the resource group turns out to hold other things', async () => {
  const setup = new Setup();
  const changes: string[] = [];
  const note = (method: string, path: string) => void (method === 'GET' || changes.push(`${method} ${path}`));
  Object.assign(setup.azure, {
    find: (work: Promise<unknown>) => work,
    all: async () => [],
    arm: async (method: string, path: string) => {
      note(method, path);
      if (path.includes('/resources?')) return { value: [{ id: 'vm' }] };
      return path.endsWith('/rg-payroll')
        ? { name: 'rg-payroll', location: 'eastus2', tags: { app: 'payroll' } }
        : null;
    },
    graph: async (method: string, path: string) => (note(method, path), {}),
  });
  const { view } = setup as unknown as { view: { subscriptions: object[]; error: unknown } };
  view.subscriptions = [{ id: 's1', name: 'Demo', owner: true }];
  setup.choose({ subscriptionId: 's1', resourceGroup: 'rg-payroll' });

  await setup.build();
  expect(view.error).toMatchObject({ message: expect.stringContaining('already holds other things') });
  expect(changes).toEqual([]);
});
