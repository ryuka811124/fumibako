import { sql } from 'kysely';
import { today } from './clock.js';
import { db } from './db/db.js';
import { runExpiryFlow } from './flows/expiry.js';
import { runRetentionFlow } from './flows/retention.js';
import { getSettings } from './services/settings.js';

const jstClock = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(11, 16);

async function ranToday(flow: string) {
  const r = await db
    .selectFrom('flow_runs')
    .select('id')
    .where('flow', '=', flow)
    .where('trigger', '=', 'スケジュール')
    .where(sql<boolean>`(started_at at time zone 'Asia/Tokyo')::date = ${today()}::date`)
    .executeTakeFirst();
  return Boolean(r);
}

/**
 * Checks once a minute. After the daily time the contract check runs once a day, and on Mondays
 * the retention review; a server that was down at that time catches up when it starts.
 */
export function startScheduler(): () => void {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const cfg = await getSettings();
      if (jstClock() < cfg.dailyAt) return;
      if (!(await ranToday('契約期限アラート'))) await runExpiryFlow('スケジュール', today());
      const monday = new Date(`${today()}T00:00:00Z`).getUTCDay() === 1;
      if (monday && !(await ranToday('保存期間の見直し'))) await runRetentionFlow('スケジュール', today());
    } catch (e) {
      console.error('scheduler', e);
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(tick, 60_000);
  void tick();
  return () => clearInterval(timer);
}
