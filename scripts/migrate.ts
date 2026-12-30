import { db, migrate } from '../server/db/db.js';

const applied = await migrate();
console.log(applied.length ? `適用しました: ${applied.join(', ')}` : 'マイグレーションは最新です');
await db.destroy();
