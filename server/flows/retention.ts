import { disposition } from '../../shared/retention.js';
import { dayOf, type Day } from '../../shared/dates.js';
import { db } from '../db/db.js';
import { notify } from '../services/notify.js';
import { reindexAll } from '../services/search.js';
import { runFlow, type Trigger } from './engine.js';

export interface RetentionRow {
  id: number;
  title: string;
  type: string;
  label: string;
  department: string;
  createdOn: Day;
  contractNumber: string | null;
  contractEnd: Day | null;
  contractStatus: string | null;
  legalHold: boolean;
  state: 'retained' | 'held' | 'due';
  until: Day | null;
  action: 'review' | 'delete' | null;
}

/** Every live document with its retention label and what is due for it today. */
export async function retentionList(today: Day): Promise<RetentionRow[]> {
  const rows = await db
    .selectFrom('documents as d')
    .innerJoin('document_types as t', 't.id', 'd.type_id')
    .innerJoin('retention_labels as r', 'r.id', 't.retention_label_id')
    .innerJoin('departments as dep', 'dep.id', 'd.department_id')
    .leftJoin('contracts as c', 'c.id', 'd.contract_id')
    .select(['d.id', 'd.title', 'd.created_at', 'd.legal_hold', 't.name as type', 'r.name as label', 'r.basis', 'r.years', 'r.action', 'dep.name as department', 'c.number', 'c.end_date', 'c.status as cstatus'])
    .where('d.deleted_at', 'is', null)
    .orderBy('d.id')
    .execute();
  return rows.map((r) => {
    const createdOn = dayOf(new Date(r.created_at));
    const d = disposition({ name: r.label, basis: r.basis, years: r.years, action: r.action }, createdOn, r.number ? { endDate: r.end_date, status: r.cstatus ?? '' } : null, r.legal_hold, today);
    return {
      id: r.id,
      title: r.title,
      type: r.type,
      label: r.label,
      department: r.department,
      createdOn,
      contractNumber: r.number,
      contractEnd: r.end_date,
      contractStatus: r.cstatus,
      legalHold: r.legal_hold,
      state: d.state,
      until: d.state === 'held' ? null : d.until,
      action: d.state === 'due' ? d.action : null
    };
  });
}

/** Weekly look at retention: legal gets one list of what has reached its period. Nothing is deleted automatically. */
export async function runRetentionFlow(trigger: Trigger, today: Day, startedBy: number | null = null) {
  return runFlow('保存期間の見直し', trigger, startedBy, async (ctx) => {
    const list = (await ctx.step('保存期間の判定', async () => {
      const all = await retentionList(today);
      const due = all.filter((r) => r.state === 'due');
      const held = all.filter((r) => r.state === 'held').length;
      return { detail: `文書 ${all.length} 件：期間満了 ${due.length} 件・リーガルホールド ${held} 件（対象外）`, value: due };
    }))!;
    await ctx.step('法務担当への通知', async () => {
      if (!list.length) return { detail: '対象なし', skipped: true };
      const legal = await db.selectFrom('users').select('id').where('role', '=', 'legal').where('active', '=', true).execute();
      for (const l of legal)
        await notify(l.id, {
          title: `保存期間が満了した文書（${list.length}件）`,
          body: '保存期間が満了した文書があります。廃棄するか、保存を延長するか判断してください。',
          link: '/retention',
          table: { head: ['文書', '種別', '保存期間', '満了日', '処理'], rows: list.slice(0, 30).map((r) => [r.title, r.type, r.label, r.until ?? '', r.action === 'delete' ? '廃棄' : '見直し']) }
        });
      return { detail: `法務担当 ${legal.length} 名へ ${list.length} 件を通知` };
    });
    return { summary: list.length ? `期間満了 ${list.length} 件を通知` : '期間満了の文書なし', value: list.length };
  });
}

export async function runReindexFlow(trigger: Trigger, startedBy: number | null) {
  return runFlow('検索インデックスの再構築', trigger, startedBy, async (ctx) => {
    const n = await ctx.step('全文書の再登録', async () => {
      const count = await reindexAll();
      return { detail: `${count} 件を登録（本文・権限・メタデータ）`, value: count };
    });
    return { summary: `${n ?? 0} 件を再登録` };
  });
}
