// Runs one automated flow by hand, as the scheduler would.
//   npx tsx scripts/flow.ts expiry|retention|reindex
import { runExpiryFlow } from '../server/flows/expiry.js';
import { runReindexFlow, runRetentionFlow } from '../server/flows/retention.js';
import { today } from '../server/clock.js';
import { pool } from '../server/db/db.js';

const which = process.argv[2];
const run =
  which === 'expiry' ? runExpiryFlow('手動', today()) : which === 'retention' ? runRetentionFlow('手動', today()) : which === 'reindex' ? runReindexFlow('手動', null) : null;
if (!run) {
  console.error('usage: tsx scripts/flow.ts expiry|retention|reindex');
  process.exit(2);
}
const r = await run;
console.log(`${r.status}（実行 #${r.runId}）：${r.summary}`);
await pool.end();
