import { buildApp } from './app.js';
import { config } from './config.js';
import { startScheduler } from './scheduler.js';
import { ensureIndex } from './services/search.js';

await ensureIndex();
const app = await buildApp();
await app.listen({ port: config.port, host: config.host });
if (config.scheduler) startScheduler();
console.log(`文箱: http://${config.host}:${config.port}`);
