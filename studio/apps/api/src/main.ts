import { buildApp } from './app.ts';
import { createEntraAuth } from './auth.ts';
import { createCloud } from './cloud.ts';
import { readConfig } from './config.ts';
import { safeFetch } from './safe-fetch.ts';
import { sampleAuth, sampleCloud, seedSample } from './sample.ts';
import { SampleWorker } from './sample-worker.ts';
import { CosmosStore, MemoryStore } from './store.ts';
import { KeyVault, MemoryVault } from './work/vault.ts';

const config = readConfig();
const sample = config.mode === 'sample';
const store = sample ? new MemoryStore() : new CosmosStore(config);
if (sample) await seedSample(store);
const auth = sample ? sampleAuth() : createEntraAuth(config);
const cloud = sample ? sampleCloud() : createCloud(config, auth, safeFetch);
const vault = sample ? new MemoryVault() : new KeyVault(config);

const app = await buildApp({
  config,
  store,
  auth,
  cloud,
  vault,
  logger: !sample,
  ...(sample ? { worker: (parts) => new SampleWorker(parts) } : {}),
});
await app.listen({ port: config.port, host: config.host });
console.log(
  `Copilot Connector Studio ${config.version} is running on port ${config.port}${sample ? ' with sample data' : ''}.`,
);

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}
