import { alertKey, dueAlerts, rollover, type Alert } from '../../shared/contracts.js';
import { jaDate, type Day } from '../../shared/dates.js';
import { yen } from '../../shared/format.js';
import { db } from '../db/db.js';
import { audit } from '../services/audit.js';
import { notify } from '../services/notify.js';
import { reindex } from '../services/search.js';
import { getSettings } from '../services/settings.js';
import { runFlow, type Trigger } from './engine.js';

const KIND_LABEL = { end: '契約満了', notice: '更新拒絶の期限' } as const;

interface Due extends Alert {
  contractId: number;
  number: string;
  title: string;
  partner: string;
  ownerId: number;
  managerId: number | null;
  amount: number | null;
}

/**
 * The daily contract check:
 *   1. contracts past their end date renew (auto-renewal) or expire;
 *   2. the alerts due today are found (the nearest threshold crossed, once per threshold);
 *   3. each owner gets one digest, and their manager one for alerts 30 days or closer;
 *   4. what was sent is recorded, so the next run does not repeat it.
 */
export async function runExpiryFlow(trigger: Trigger, today: Day, startedBy: number | null = null) {
  return runFlow('契約期限アラート', trigger, startedBy, async (ctx) => {
    const cfg = await getSettings();

    const rolled = await ctx.step('満了日を過ぎた契約の処理', async () => {
      const past = await db.selectFrom('contracts').selectAll().where('status', '=', '有効').where('end_date', '<', today).execute();
      let renewed = 0;
      let expired = 0;
      const touched: number[] = [];
      for (const c of past) {
        const r = rollover({ startDate: c.start_date, endDate: c.end_date, autoRenew: c.auto_renew, renewalMonths: c.renewal_months, noticeDays: c.notice_days, status: c.status }, today);
        if (!r) continue;
        await db.transaction().execute(async (tx) => {
          await tx.updateTable('contracts').set({ status: r.status, end_date: r.endDate, updated_at: new Date() }).where('id', '=', c.id).execute();
          await audit(
            { actorId: null, action: r.status === '有効' ? '自動更新' : '満了', objectType: 'contract', objectId: c.id, objectLabel: `${c.number} ${c.title}`, detail: { endDate: c.end_date, newEndDate: r.endDate, renewals: r.renewals } },
            tx
          );
        });
        if (r.status === '有効') renewed++;
        else expired++;
        touched.push(c.id);
      }
      if (touched.length) {
        const docs = await db.selectFrom('documents').select('id').where('contract_id', 'in', touched).execute();
        await reindex(docs.map((d) => d.id));
      }
      return { detail: `対象 ${past.length} 件：自動更新 ${renewed} 件・満了 ${expired} 件`, value: { renewed, expired } };
    });

    const due = (await ctx.step('期限が近い契約の抽出', async () => {
      const rows = await db
        .selectFrom('contracts as c')
        .innerJoin('partners as p', 'p.id', 'c.partner_id')
        .innerJoin('users as o', 'o.id', 'c.owner_id')
        .select(['c.id', 'c.number', 'c.title', 'c.start_date', 'c.end_date', 'c.auto_renew', 'c.renewal_months', 'c.notice_days', 'c.status', 'c.amount', 'c.owner_id', 'o.manager_id', 'p.name as partner'])
        .where('c.status', '=', '有効')
        .where('c.end_date', 'is not', null)
        .execute();
      const sent = await db.selectFrom('alerts_sent').selectAll().where('contract_id', 'in', rows.length ? rows.map((r) => r.id) : [-1]).execute();
      const sentBy = new Map<number, Set<string>>();
      for (const s of sent) {
        if (!sentBy.has(s.contract_id)) sentBy.set(s.contract_id, new Set());
        sentBy.get(s.contract_id)!.add(alertKey(s.kind, s.threshold, s.target_date));
      }
      const out: Due[] = [];
      for (const r of rows) {
        const terms = { startDate: r.start_date, endDate: r.end_date, autoRenew: r.auto_renew, renewalMonths: r.renewal_months, noticeDays: r.notice_days, status: r.status };
        for (const a of dueAlerts(terms, today, { end: cfg.endThresholds, notice: cfg.noticeThresholds }, sentBy.get(r.id) ?? new Set()))
          out.push({ ...a, contractId: r.id, number: r.number, title: r.title, partner: r.partner, ownerId: r.owner_id, managerId: r.manager_id, amount: r.amount });
      }
      const notices = out.filter((d) => d.kind === 'notice').length;
      return { detail: `有効な契約 ${rows.length} 件中 ${out.length} 件が対象（更新拒絶の期限 ${notices} 件・満了 ${out.length - notices} 件）`, value: out };
    })) as Due[];

    const mails = await ctx.step('担当者と上長への通知', async () => {
      if (due.length === 0) return { detail: '通知対象なし', skipped: true, value: { owners: 0, managers: 0, failed: 0 } };
      const head = ['契約番号', '契約名', '相手先', '期限', '期限日', '残り', '金額'];
      const row = (d: Due) => [d.number, d.title, d.partner, KIND_LABEL[d.kind], jaDate(d.targetDate), `${d.daysLeft}日`, yen(d.amount)];
      const byOwner = Map.groupBy(due, (d) => d.ownerId);
      const byManager = Map.groupBy(
        due.filter((d) => d.threshold <= 30 && d.managerId !== null),
        (d) => d.managerId!
      );
      let failed = 0;
      for (const [owner, list] of byOwner) {
        const r = await notify(owner, {
          title: `契約の期限が近づいています（${list.length}件）`,
          body: `担当の契約に期限が近いものがあります。更新・解約の方針を決め、必要なら相手先へ連絡してください。`,
          link: list.length === 1 ? `/contracts/${list[0].contractId}` : '/contracts?due=1',
          table: { head, rows: list.map(row) }
        });
        if (r === '失敗') failed++;
      }
      for (const [manager, list] of byManager) {
        const r = await notify(manager, {
          title: `部下の担当契約：期限30日以内（${list.length}件）`,
          body: `期限まで30日以内の契約があります。担当者の対応状況を確認してください。`,
          link: '/contracts?due=1',
          table: { head, rows: list.map(row) }
        });
        if (r === '失敗') failed++;
      }
      return {
        detail: `担当者 ${byOwner.size} 名・上長 ${byManager.size} 名へ通知${failed ? `（メール失敗 ${failed} 件）` : ''}`,
        warn: failed > 0,
        value: { owners: byOwner.size, managers: byManager.size, failed }
      };
    });

    await ctx.step('送信記録', async () => {
      if (due.length === 0) return { detail: '記録なし', skipped: true };
      await db
        .insertInto('alerts_sent')
        .values(due.map((d) => ({ contract_id: d.contractId, kind: d.kind, threshold: d.threshold, target_date: d.targetDate })))
        .onConflict((oc) => oc.doNothing())
        .execute();
      return { detail: `${due.length} 件を記録（同じ期限・しきい値では再送しません）` };
    });

    const r = rolled ?? { renewed: 0, expired: 0 };
    const m = mails ?? { owners: 0, managers: 0, failed: 0 };
    const parts = [due.length ? `通知 ${due.length} 件（担当 ${m.owners} 名・上長 ${m.managers} 名）` : '通知対象なし'];
    if (r.renewed) parts.push(`自動更新 ${r.renewed} 件`);
    if (r.expired) parts.push(`満了 ${r.expired} 件`);
    return { summary: parts.join('・'), value: { due: due.length, ...r } };
  });
}
