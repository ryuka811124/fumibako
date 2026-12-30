import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { z } from 'zod';
import { noticeDeadline, urgency } from '../../shared/contracts.js';
import { addDays, isDay } from '../../shared/dates.js';
import { me } from '../auth.js';
import { today } from '../clock.js';
import { db } from '../db/db.js';
import { HttpError, readable, type SessionUser } from '../services/access.js';
import { analyzeContract, canEditContract, createContract, renewContract, requireContract, terminateContract, updateContract } from '../services/contracts.js';
import { id, json, parse, readForm } from './util.js';

const day = z.string().refine(isDay, '日付が正しくありません');

/** The contracts a user may see, as a WHERE condition on table alias c. */
function visible(u: SessionUser) {
  return u.role === 'admin' || u.role === 'legal' || u.role === 'auditor' ? sql<boolean>`true` : sql<boolean>`(c.department_id = ${u.department_id} or c.owner_id = ${u.id})`;
}

const terms = (c: { start_date: string; end_date: string | null; auto_renew: boolean; renewal_months: number | null; notice_days: number | null; status: '下書き' | '承認待ち' | '有効' | '満了' | '解約' }) => ({
  startDate: c.start_date,
  endDate: c.end_date,
  autoRenew: c.auto_renew,
  renewalMonths: c.renewal_months,
  noticeDays: c.notice_days,
  status: c.status
});

export async function contractRoutes(app: FastifyInstance) {
  app.get('/api/contracts', async (req) => {
    const u = me(req);
    const q = parse(
      z.object({
        status: z.string().optional(),
        due: z.string().optional(),
        partner: z.coerce.number().int().optional(),
        department: z.coerce.number().int().optional(),
        q: z.string().optional(),
        sort: z.enum(['due', 'number', 'amount', 'updated']).default('due')
      }),
      req.query
    );
    let base = db
      .selectFrom('contracts as c')
      .innerJoin('partners as p', 'p.id', 'c.partner_id')
      .innerJoin('departments as d', 'd.id', 'c.department_id')
      .innerJoin('users as o', 'o.id', 'c.owner_id')
      .innerJoin('document_types as t', 't.id', 'c.type_id')
      .select(['c.id', 'c.number', 'c.title', 'c.status', 'c.start_date', 'c.end_date', 'c.amount', 'c.auto_renew', 'c.renewal_months', 'c.notice_days', 'c.updated_at', 'p.name as partner', 'p.id as partnerId', 'd.name as department', 'o.name as owner', 't.name as type'])
      .where(visible(u));
    if (q.status) base = base.where('c.status', '=', q.status as never);
    if (q.partner) base = base.where('c.partner_id', '=', q.partner);
    if (q.department) base = base.where('c.department_id', '=', q.department);
    if (q.q?.trim()) {
      const like = `%${q.q.trim().replace(/[%_\\]/g, '\\$&')}%`;
      base = base.where((eb) => eb.or([eb('c.title', 'ilike', like), eb('c.number', 'ilike', like), eb('p.name', 'ilike', like)]));
    }
    const t = today();
    let rows = (await base.execute()).map((c) => ({ ...c, urgency: urgency(terms(c), t), noticeBy: noticeDeadline(terms(c)) }));
    if (q.due) rows = rows.filter((r) => r.status === '有効' && r.urgency.daysLeft !== null && r.urgency.daysLeft <= 90);
    const order = { expired: 0, critical: 1, warning: 2, ok: 3, none: 4 };
    rows.sort((a, b) =>
      q.sort === 'number'
        ? b.number.localeCompare(a.number)
        : q.sort === 'amount'
          ? (b.amount ?? -1) - (a.amount ?? -1)
          : q.sort === 'updated'
            ? String(b.updated_at).localeCompare(String(a.updated_at))
            : order[a.urgency.level] - order[b.urgency.level] || (a.urgency.daysLeft ?? 1e9) - (b.urgency.daysLeft ?? 1e9) || a.number.localeCompare(b.number)
    );
    const counts = { total: rows.length, active: rows.filter((r) => r.status === '有効').length, critical: rows.filter((r) => r.urgency.level === 'critical').length, warning: rows.filter((r) => r.urgency.level === 'warning').length };
    return { today: t, counts, rows };
  });

  app.post('/api/contracts/analyze', async (req) => {
    me(req);
    const { file } = await readForm(req);
    if (!file) throw new HttpError(400, 'ファイルを添付してください');
    return analyzeContract(file);
  });

  app.post('/api/contracts', async (req) => {
    const u = me(req);
    const { fields, file } = await readForm(req);
    if (!file) throw new HttpError(400, '契約書のファイルを添付してください');
    const c = parse(
      z.object({
        title: z.string().trim().min(1, '契約名を入力してください').max(200),
        partnerId: z.number().int().nullable().default(null),
        partnerName: z.string().max(100).nullable().default(null),
        departmentId: z.number().int(),
        ownerId: z.number().int(),
        typeId: z.number().int(),
        startDate: day,
        endDate: day.nullable(),
        amount: z.number().int().nonnegative().nullable(),
        autoRenew: z.boolean(),
        renewalMonths: z.number().int().min(1).max(120).nullable(),
        noticeDays: z.number().int().min(1).max(365).nullable(),
        notes: z.string().max(2000).default(''),
        confidentiality: z.enum(['公開', '社内', '機密']).default('社内')
      }),
      json(fields, 'meta')
    );
    return createContract(u, c, file);
  });

  app.get('/api/contracts/:id', async (req) => {
    const u = me(req);
    const c = await requireContract(u, id((req.params as { id: string }).id));
    const [info, docs, alerts, events] = await Promise.all([
      db
        .selectFrom('contracts as c')
        .innerJoin('partners as p', 'p.id', 'c.partner_id')
        .innerJoin('departments as d', 'd.id', 'c.department_id')
        .innerJoin('users as o', 'o.id', 'c.owner_id')
        .innerJoin('document_types as t', 't.id', 'c.type_id')
        .leftJoin('users as m', 'm.id', 'o.manager_id')
        .select(['p.name as partner', 'p.id as partnerId', 'd.name as department', 'o.name as owner', 'm.name as ownerManager', 't.name as type'])
        .where('c.id', '=', c.id)
        .executeTakeFirstOrThrow(),
      db
        .selectFrom('documents')
        .innerJoin('document_types as t', 't.id', 'documents.type_id')
        .leftJoin('versions as v', 'v.id', 'documents.current_version_id')
        .select(['documents.id', 'documents.title', 'documents.status', 'documents.confidentiality', 'documents.updated_at', 't.name as type', 'v.major', 'v.minor'])
        .where('documents.contract_id', '=', c.id)
        .where('documents.deleted_at', 'is', null)
        .where(readable(u))
        .orderBy('documents.created_at')
        .execute(),
      db.selectFrom('alerts_sent').selectAll().where('contract_id', '=', c.id).orderBy('sent_at', 'desc').execute(),
      db
        .selectFrom('audit_events as e')
        .leftJoin('users as a', 'a.id', 'e.actor_id')
        .select(['e.id', 'e.at', 'e.action', 'e.detail', 'a.name as actor'])
        .where('e.object_type', '=', 'contract')
        .where('e.object_id', '=', c.id)
        .orderBy('e.id', 'desc')
        .execute()
    ]);
    const t = today();
    const notice = noticeDeadline(terms(c));
    return {
      ...c,
      ...info,
      canEdit: canEditContract(u, c),
      today: t,
      urgency: urgency(terms(c), t),
      noticeBy: notice,
      nextAlerts: c.status === '有効' && c.end_date ? { endDate: c.end_date, noticeBy: notice, lastNoticeDay: notice ? addDays(notice, 0) : null } : null,
      documents: docs.map((d) => ({ ...d, version: d.major === null ? '' : `${d.major}.${d.minor}` })),
      alerts,
      events
    };
  });

  app.patch('/api/contracts/:id', async (req) => {
    const u = me(req);
    const patch = parse(
      z.object({
        title: z.string().max(200).optional(),
        ownerId: z.number().int().optional(),
        startDate: day.optional(),
        endDate: day.nullable().optional(),
        amount: z.number().int().nonnegative().nullable().optional(),
        autoRenew: z.boolean().optional(),
        renewalMonths: z.number().int().min(1).max(120).nullable().optional(),
        noticeDays: z.number().int().min(1).max(365).nullable().optional(),
        notes: z.string().max(2000).optional()
      }),
      req.body
    );
    await updateContract(u, id((req.params as { id: string }).id), patch);
    return { ok: true };
  });

  app.post('/api/contracts/:id/terminate', async (req) => {
    const b = parse(z.object({ on: day, reason: z.string().max(500) }), req.body);
    await terminateContract(me(req), id((req.params as { id: string }).id), b.on, b.reason);
    return { ok: true };
  });

  app.post('/api/contracts/:id/renew', async (req) => {
    const b = parse(z.object({ endDate: day, note: z.string().max(500).default('') }), req.body);
    await renewContract(me(req), id((req.params as { id: string }).id), b.endDate, b.note);
    return { ok: true };
  });

  app.get('/api/partners', async (req) => {
    const u = me(req);
    const rows = await db
      .selectFrom('partners as p')
      .leftJoin('contracts as c', (j) => j.onRef('c.partner_id', '=', 'p.id').on(visible(u)))
      .select([
        'p.id', 'p.name', 'p.kana', 'p.industry', 'p.address',
        sql<number>`count(c.id)::int`.as('contracts'),
        sql<number>`count(c.id) filter (where c.status = '有効')::int`.as('active'),
        sql<number>`coalesce(sum(c.amount) filter (where c.status = '有効'), 0)::bigint`.as('activeAmount'),
        sql<string | null>`min(c.end_date) filter (where c.status = '有効' and c.end_date >= ${today()})`.as('nextEnd')
      ])
      .groupBy('p.id')
      .orderBy('p.kana')
      .execute();
    return rows;
  });

  app.get('/api/partners/:id', async (req) => {
    const u = me(req);
    const pid = id((req.params as { id: string }).id);
    const p = await db.selectFrom('partners').selectAll().where('id', '=', pid).executeTakeFirst();
    if (!p) throw new HttpError(404, '取引先が見つかりません');
    const contracts = await db
      .selectFrom('contracts as c')
      .innerJoin('departments as d', 'd.id', 'c.department_id')
      .select(['c.id', 'c.number', 'c.title', 'c.status', 'c.start_date', 'c.end_date', 'c.amount', 'c.auto_renew', 'c.renewal_months', 'c.notice_days', 'd.name as department'])
      .where('c.partner_id', '=', pid)
      .where(visible(u))
      .orderBy('c.start_date', 'desc')
      .execute();
    const documents = await db
      .selectFrom('documents')
      .innerJoin('document_types as t', 't.id', 'documents.type_id')
      .select(['documents.id', 'documents.title', 'documents.status', 'documents.updated_at', 't.name as type'])
      .where('documents.partner_id', '=', pid)
      .where('documents.deleted_at', 'is', null)
      .where(readable(u))
      .orderBy('documents.updated_at', 'desc')
      .limit(100)
      .execute();
    const t = today();
    return { ...p, contracts: contracts.map((c) => ({ ...c, urgency: urgency(terms(c), t) })), documents };
  });
}
