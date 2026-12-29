import { buildApp } from './app.ts';
import { createEntraAuth } from './auth.ts';
import { createCloud } from './cloud.ts';
import { readConfig } from './config.ts';
import { safeFetch } from './safe-fetch.ts';
import { sampleAuth, sampleCloud, seedSample, startSampleRunner } from './sample.ts';
import { CosmosStore, MemoryStore } from './store.ts';

const config = readConfig();
const sample = config.mode === 'sample';
const store = sample ? new MemoryStore() : new CosmosStore(config);
if (sample) await seedSample(store);
const auth = sample ? sampleAuth() : createEntraAuth(config);
const cloud = sample ? sampleCloud() : createCloud(config, auth, safeFetch);

const app = await buildApp({ config, store, auth, cloud, logger: !sample });
await app.listen({ port: config.port, host: config.host });
if (sample) startSampleRunner(app);
console.log(
  `Copilot Connector Studio ${config.version} is running on port ${config.port}${sample ? ' with sample data' : ''}.`,
);

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}
