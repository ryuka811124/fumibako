import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { z } from 'zod';
import { describePrincipal } from '../../shared/acl.js';
import { urgency } from '../../shared/contracts.js';
import { addDays, isDay } from '../../shared/dates.js';
import { COOKIE, login, logout, me, setSessionCookie } from '../auth.js';
import { today } from '../clock.js';
import { db } from '../db/db.js';
import { runExpiryFlow } from '../flows/expiry.js';
import { retentionList, runReindexFlow, runRetentionFlow } from '../flows/retention.js';
import { HttpError, readable, readableLibraries, requireRole } from '../services/access.js';
import { audit, verifyChain } from '../services/audit.js';
import { disposeDocument } from '../services/documents.js';
import { search } from '../services/search.js';
import { getSettings, parseThresholds, setSetting } from '../services/settings.js';
import { id, parse } from './util.js';

const day = z.string().refine(isDay, '日付が正しくありません');

export async function adminRoutes(app: FastifyInstance) {
  // ---- sign-in
  app.post('/api/login', async (req, reply) => {
    const b = parse(z.object({ email: z.string().max(200), password: z.string().max(200) }), req.body);
    const r = await login(b.email, b.password);
    if (!r) {
      await audit({ actorId: null, action: 'ログイン失敗', objectType: 'user', objectId: null, objectLabel: b.email.slice(0, 100) });
      throw new HttpError(401, 'メールアドレスかパスワードが違います');
    }
    await audit({ actorId: r.user.id, action: 'ログイン', objectType: 'user', objectId: r.user.id, objectLabel: r.user.name });
    setSessionCookie(reply, r.token);
    return { ok: true };
  });

  app.post('/api/logout', async (req, reply) => {
    await logout(req.cookies[COOKIE]);
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/me', async (req) => {
    const u = me(req);
    const dept = await db.selectFrom('departments').select('name').where('id', '=', u.department_id).executeTakeFirstOrThrow();
    const unread = await db.selectFrom('notifications').select(sql<number>`count(*)::int`.as('n')).where('user_id', '=', u.id).where('read_at', 'is', null).executeTakeFirstOrThrow();
    const pending = await db.selectFrom('approval_steps').select(sql<number>`count(*)::int`.as('n')).where('approver_id', '=', u.id).where('status', '=', '承認待ち').executeTakeFirstOrThrow();
    return { ...u, department: dept.name, unread: unread.n, pendingApprovals: pending.n, today: today() };
  });

  // ---- lists for forms and pickers
  app.get('/api/lookup', async (req) => {
    const u = me(req);
    const [departments, types, partners, users, labels, libs] = await Promise.all([
      db.selectFrom('departments').selectAll().orderBy('id').execute(),
      db.selectFrom('document_types as t').innerJoin('retention_labels as r', 'r.id', 't.retention_label_id').select(['t.id', 't.code', 't.name', 't.is_contract', 't.requires_approval', 'r.name as retention']).orderBy('t.sort').execute(),
      db.selectFrom('partners').select(['id', 'name', 'kana']).orderBy('kana').execute(),
      db.selectFrom('users as u').innerJoin('departments as d', 'd.id', 'u.department_id').select(['u.id', 'u.name', 'u.title', 'u.role', 'u.department_id', 'd.name as department']).where('u.active', '=', true).orderBy('u.department_id').orderBy('u.id').execute(),
      db.selectFrom('retention_labels').selectAll().orderBy('id').execute(),
      readableLibraries(u)
    ]);
    const libraries = (await db.selectFrom('libraries').select(['id', 'name', 'department_id']).orderBy('id').execute()).filter((l) => libs.has(l.id)).map((l) => ({ ...l, level: libs.get(l.id) }));
    return { departments, types, partners, users, labels, libraries };
  });

  // ---- search
  app.post('/api/search', async (req) => {
    const u = me(req);
    const b = parse(
      z.object({
        q: z.string().max(500).default(''),
        field: z.enum(['all', 'title', 'content']).optional(),
        filters: z
          .object({
            departments: z.array(z.string()).optional(),
            partners: z.array(z.string()).optional(),
            types: z.array(z.string()).optional(),
            statuses: z.array(z.string()).optional(),
            years: z.array(z.number().int()).optional(),
            confidentiality: z.array(z.string()).optional(),
            endBefore: day.nullable().optional(),
            endAfter: day.nullable().optional()
          })
          .optional(),
        sort: z.enum(['relevance', 'updated', 'end']).optional(),
        page: z.number().int().min(1).max(250).optional(),
        perPage: z.number().int().min(1).max(50).optional()
      }),
      req.body
    );
    return search(u, b);
  });

  // ---- dashboard
  app.get('/api/dashboard', async (req) => {
    const u = me(req);
    const t = today();
    const seeAll = u.role === 'admin' || u.role === 'legal' || u.role === 'auditor';
    const contracts = await db
      .selectFrom('contracts as c')
      .innerJoin('partners as p', 'p.id', 'c.partner_id')
      .select(['c.id', 'c.number', 'c.title', 'c.status', 'c.start_date', 'c.end_date', 'c.amount', 'c.auto_renew', 'c.renewal_months', 'c.notice_days', 'c.owner_id', 'p.name as partner'])
      .where(seeAll ? sql<boolean>`true` : sql<boolean>`(c.department_id = ${u.department_id} or c.owner_id = ${u.id})`)
      .execute();
    const withU = contracts.map((c) => ({
      ...c,
      urgency: urgency({ startDate: c.start_date, endDate: c.end_date, autoRenew: c.auto_renew, renewalMonths: c.renewal_months, noticeDays: c.notice_days, status: c.status }, t)
    }));
    const upcoming = withU.filter((c) => c.status === '有効' && c.urgency.daysLeft !== null && c.urgency.daysLeft >= 0 && c.urgency.daysLeft <= 90).sort((a, b) => a.urgency.daysLeft! - b.urgency.daysLeft!);
    // contracts ending per month, next 12 months
    const months: { month: string; 自動更新: number; 期間満了: number }[] = [];
    for (let i = 0; i < 12; i++) {
      const m = new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 1 + i, 1)).toISOString().slice(0, 7);
      const ending = withU.filter((c) => c.status === '有効' && c.end_date?.startsWith(m));
      months.push({ month: m, 自動更新: ending.filter((c) => c.auto_renew).length, 期間満了: ending.filter((c) => !c.auto_renew).length });
    }
    const [pending, recent, checkedOut, byType, notifications, totals] = await Promise.all([
      db
        .selectFrom('approval_steps as s')
        .innerJoin('approvals as a', 'a.id', 's.approval_id')
        .innerJoin('documents as d', 'd.id', 'a.document_id')
        .innerJoin('users as r', 'r.id', 'a.requested_by')
        .select(['a.id', 's.name as step', 'd.id as documentId', 'd.title', 'r.name as requester', 'a.requested_at'])
        .where('s.approver_id', '=', u.id)
        .where('s.status', '=', '承認待ち')
        .orderBy('a.requested_at')
        .limit(8)
        .execute(),
      db
        .selectFrom('documents')
        .innerJoin('document_types as t', 't.id', 'documents.type_id')
        .leftJoin('versions as v', 'v.id', 'documents.current_version_id')
        .leftJoin('users as m', 'm.id', 'v.created_by')
        .select(['documents.id', 'documents.title', 'documents.status', 'documents.updated_at', 't.name as type', 'v.major', 'v.minor', 'm.name as modifiedBy'])
        .where('documents.deleted_at', 'is', null)
        .where(readable(u))
        .orderBy('documents.updated_at', 'desc')
        .limit(8)
        .execute(),
      db.selectFrom('documents').select(['id', 'title', 'checked_out_at']).where('checked_out_by', '=', u.id).where('deleted_at', 'is', null).execute(),
      db
        .selectFrom('documents')
        .innerJoin('document_types as t', 't.id', 'documents.type_id')
        .select(['t.name as type', sql<number>`count(*)::int`.as('n')])
        .where('documents.deleted_at', 'is', null)
        .where(readable(u))
        .groupBy('t.name')
        .orderBy('n', 'desc')
        .execute(),
      db.selectFrom('notifications').selectAll().where('user_id', '=', u.id).orderBy('id', 'desc').limit(6).execute(),
      db
        .selectFrom('documents')
        .select([sql<number>`count(*)::int`.as('docs'), sql<number>`count(*) filter (where status = '承認待ち')::int`.as('inApproval')])
        .where('deleted_at', 'is', null)
        .where(readable(u))
        .executeTakeFirstOrThrow()
    ]);
    return {
      today: t,
      stats: {
        documents: totals.docs,
        inApproval: totals.inApproval,
        activeContracts: withU.filter((c) => c.status === '有効').length,
        due30: upcoming.filter((c) => c.urgency.daysLeft! <= 30).length,
        due90: upcoming.length,
        myPending: pending.length
      },
      upcoming: upcoming.slice(0, 8),
      months,
      pending,
      recent: recent.map((r) => ({ ...r, version: r.major === null ? '' : `${r.major}.${r.minor}` })),
      checkedOut,
      byType,
      notifications
    };
  });

  app.get('/api/notifications', async (req) => {
    const u = me(req);
    return db.selectFrom('notifications').selectAll().where('user_id', '=', u.id).orderBy('id', 'desc').limit(50).execute();
  });

  app.post('/api/notifications/read', async (req) => {
    const u = me(req);
    const b = parse(z.object({ ids: z.array(z.number().int()).optional() }), req.body ?? {});
    let q = db.updateTable('notifications').set({ read_at: new Date() }).where('user_id', '=', u.id).where('read_at', 'is', null);
    if (b.ids?.length) q = q.where('id', 'in', b.ids);
    await q.execute();
    return { ok: true };
  });

  // ---- audit report
  const auditFilter = z.object({
    from: day.optional(),
    to: day.optional(),
    actor: z.coerce.number().int().optional(),
    action: z.string().optional(),
    objectType: z.enum(['document', 'contract', 'partner', 'user', 'settings', 'flow']).optional(),
    q: z.string().optional(),
    page: z.coerce.number().int().min(1).default(1)
  });
  type AuditFilter = z.infer<typeof auditFilter>;
  const auditQuery = (f: AuditFilter) => {
    let q = db.selectFrom('audit_events as e').leftJoin('users as a', 'a.id', 'e.actor_id').leftJoin('departments as d', 'd.id', 'a.department_id');
    if (f.from) q = q.where('e.at', '>=', new Date(`${f.from}T00:00:00+09:00`));
    if (f.to) q = q.where('e.at', '<', new Date(`${addDays(f.to, 1)}T00:00:00+09:00`));
    if (f.actor) q = q.where('e.actor_id', '=', f.actor);
    if (f.action) q = q.where('e.action', '=', f.action);
    if (f.objectType) q = q.where('e.object_type', '=', f.objectType);
    if (f.q?.trim()) q = q.where('e.object_label', 'ilike', `%${f.q.trim().replace(/[%_\\]/g, '\\$&')}%`);
    return q;
  };

  app.get('/api/audit', async (req) => {
    const u = me(req);
    requireRole(u, 'auditor', 'admin', 'legal');
    const f = parse(auditFilter, req.query);
    const q = auditQuery(f);
    const per = 100;
    const [total, rows, actions] = await Promise.all([
      q.select(sql<number>`count(*)::int`.as('n')).executeTakeFirstOrThrow(),
      q
        .select(['e.id', 'e.at', 'e.action', 'e.object_type', 'e.object_id', 'e.object_label', 'e.detail', 'e.hash', 'a.name as actor', 'd.name as department'])
        .orderBy('e.id', 'desc')
        .limit(per)
        .offset((f.page - 1) * per)
        .execute(),
      db.selectFrom('audit_events').select(['action', sql<number>`count(*)::int`.as('n')]).groupBy('action').orderBy('n', 'desc').execute()
    ]);
    return { total: total.n, page: f.page, pages: Math.max(1, Math.ceil(total.n / per)), rows, actions };
  });

  app.get('/api/audit.csv', async (req, reply) => {
    const u = me(req);
    requireRole(u, 'auditor', 'admin', 'legal');
    const f = parse(auditFilter, req.query);
    const rows = await auditQuery(f)
      .select(['e.id', 'e.at', 'e.action', 'e.object_type', 'e.object_id', 'e.object_label', 'e.detail', 'e.hash', 'a.name as actor', 'a.email', 'd.name as department'])
      .orderBy('e.id')
      .limit(100_000)
      .execute();
    const cell = (v: unknown) => {
      const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
      // a leading = + - @ would run as a formula in a spreadsheet
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const jst = (d: Date) => new Date(d.getTime() + 9 * 3600_000).toISOString().replace('T', ' ').slice(0, 19);
    const head = ['ID', '日時（JST）', '操作者', 'メール', '部署', '操作', '対象の種類', '対象ID', '対象', '詳細', 'ハッシュ'];
    const lines = [head.join(','), ...rows.map((r) => [r.id, jst(new Date(r.at)), r.actor ?? 'システム', r.email ?? '', r.department ?? '', r.action, r.object_type, r.object_id ?? '', r.object_label, r.detail, r.hash].map(cell).join(','))];
    await audit({ actorId: u.id, action: '監査ログ出力', objectType: 'settings', objectId: null, objectLabel: '監査レポート CSV', detail: { ...f, rows: rows.length } });
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="audit.csv"; filename*=UTF-8''${encodeURIComponent(`監査ログ_${today()}.csv`)}`)
      .send('\ufeff' + lines.join('\r\n') + '\r\n');
  });

  app.post('/api/audit/verify', async (req) => {
    const u = me(req);
    requireRole(u, 'auditor', 'admin', 'legal');
    const r = await verifyChain();
    await audit({ actorId: u.id, action: '改ざん検証', objectType: 'settings', objectId: null, objectLabel: '監査ログ', detail: { ok: r.ok, checked: r.checked } });
    return r;
  });

  /** Summary for the report page: activity per day, by action, by person, and the events worth a closer look. */
  app.get('/api/audit/report', async (req) => {
    const u = me(req);
    requireRole(u, 'auditor', 'admin', 'legal');
    const f = parse(z.object({ from: day, to: day }), req.query);
    const q = auditQuery({ ...f, page: 1 });
    const [perDay, byAction, byActor, denied, confidential, failedLogins] = await Promise.all([
      q.select([sql<string>`to_char(e.at at time zone 'Asia/Tokyo', 'YYYY-MM-DD')`.as('day'), sql<number>`count(*)::int`.as('n')]).groupBy('day').orderBy('day').execute(),
      q.select(['e.action', sql<number>`count(*)::int`.as('n')]).groupBy('e.action').orderBy('n', 'desc').execute(),
      q.select(['a.name as actor', 'd.name as department', sql<number>`count(*)::int`.as('n')]).where('e.actor_id', 'is not', null).groupBy(['a.name', 'd.name']).orderBy('n', 'desc').limit(10).execute(),
      q.select(['e.id', 'e.at', 'e.object_label', 'e.detail', 'a.name as actor']).where('e.action', '=', 'アクセス拒否').orderBy('e.id', 'desc').limit(20).execute(),
      q
        .innerJoin('documents as doc', (j) => j.onRef('doc.id', '=', 'e.object_id').on('e.object_type', '=', 'document'))
        .select(['e.id', 'e.at', 'e.action', 'e.object_id', 'e.object_label', 'a.name as actor'])
        .where('doc.confidentiality', '=', '機密')
        .where('e.action', 'in', ['表示', 'ダウンロード'])
        .orderBy('e.id', 'desc')
        .limit(20)
        .execute(),
      q.select(sql<number>`count(*)::int`.as('n')).where('e.action', '=', 'ログイン失敗').executeTakeFirstOrThrow()
    ]);
    return { ...f, perDay, byAction, byActor, denied, confidential, failedLogins: failedLogins.n };
  });

  // ---- retention
  app.get('/api/retention', async (req) => {
    const u = me(req);
    requireRole(u, 'legal', 'admin', 'auditor');
    const rows = await retentionList(today());
    const labels = await db.selectFrom('retention_labels').selectAll().orderBy('id').execute();
    const types = await db.selectFrom('document_types').select(['name', 'retention_label_id']).orderBy('sort').execute();
    return {
      today: today(),
      labels: labels.map((l) => ({ ...l, types: types.filter((t) => t.retention_label_id === l.id).map((t) => t.name), count: rows.filter((r) => r.label === l.name).length })),
      due: rows.filter((r) => r.state === 'due'),
      held: rows.filter((r) => r.state === 'held'),
      soon: rows.filter((r) => r.state === 'retained' && r.until && r.until <= addDays(today(), 180)).sort((a, b) => a.until!.localeCompare(b.until!))
    };
  });

  app.post('/api/retention/:id/dispose', async (req) => {
    const b = parse(z.object({ reason: z.string().max(500).default('保存期間満了') }), req.body ?? {});
    await disposeDocument(me(req), id((req.params as { id: string }).id), b.reason);
    return { ok: true };
  });

  // ---- automatic flows
  app.get('/api/flows', async (req) => {
    const u = me(req);
    requireRole(u, 'admin', 'legal', 'auditor');
    const runs = await db.selectFrom('flow_runs as r').leftJoin('users as u', 'u.id', 'r.started_by').select(['r.id', 'r.flow', 'r.trigger', 'r.status', 'r.summary', 'r.started_at', 'r.finished_at', 'u.name as startedBy']).orderBy('r.started_at', 'desc').orderBy('r.id', 'desc').limit(60).execute();
    const steps = runs.length ? await db.selectFrom('flow_steps').selectAll().where('run_id', 'in', runs.map((r) => r.id)).orderBy('seq').execute() : [];
    const cfg = await getSettings();
    return { dailyAt: cfg.dailyAt, runs: runs.map((r) => ({ ...r, steps: steps.filter((s) => s.run_id === r.id) })) };
  });

  app.post('/api/flows/run', async (req) => {
    const u = me(req);
    requireRole(u, 'admin', 'legal');
    const b = parse(z.object({ flow: z.enum(['契約期限アラート', '保存期間の見直し', '検索インデックスの再構築']) }), req.body);
    const r = b.flow === '契約期限アラート' ? await runExpiryFlow('手動', today(), u.id) : b.flow === '保存期間の見直し' ? await runRetentionFlow('手動', today(), u.id) : await runReindexFlow('手動', u.id);
    await audit({ actorId: u.id, action: 'フロー手動実行', objectType: 'flow', objectId: r.runId, objectLabel: b.flow, detail: { status: r.status, summary: r.summary } });
    return r;
  });

  // ---- settings
  app.get('/api/settings', async (req) => {
    const u = me(req);
    requireRole(u, 'admin', 'legal');
    const cfg = await getSettings();
    const libs = await db.selectFrom('libraries').select(['id', 'name']).orderBy('id').execute();
    const perms = await db.selectFrom('library_permissions').selectAll().execute();
    const [users, depts] = await Promise.all([db.selectFrom('users').select(['id', 'name']).execute(), db.selectFrom('departments').select(['id', 'name']).execute()]);
    const n = { users: new Map(users.map((x) => [x.id, x.name])), depts: new Map(depts.map((x) => [x.id, x.name])) };
    return { ...cfg, libraries: libs.map((l) => ({ ...l, grants: perms.filter((p) => p.library_id === l.id).map((p) => ({ ...p, name: describePrincipal(p.principal, n) })) })) };
  });

  app.put('/api/settings', async (req) => {
    const u = me(req);
    requireRole(u, 'admin');
    const b = parse(
      z.object({
        endThresholds: z.string(),
        noticeThresholds: z.string(),
        dailyAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, '時刻は HH:MM で入力してください'),
        approvalAmountThreshold: z.number().int().min(0),
        executiveApproverId: z.number().int().nullable(),
        legalApproverId: z.number().int().nullable()
      }),
      req.body
    );
    const end = parseThresholds(b.endThresholds);
    const notice = parseThresholds(b.noticeThresholds);
    if (!end || !notice) throw new HttpError(400, '通知日数は 1〜365 の整数をカンマ区切りで6個まで入力してください');
    const before = await getSettings();
    const after = { ...before, endThresholds: end, noticeThresholds: notice, dailyAt: b.dailyAt, approvalAmountThreshold: b.approvalAmountThreshold, executiveApproverId: b.executiveApproverId, legalApproverId: b.legalApproverId };
    for (const k of ['endThresholds', 'noticeThresholds', 'dailyAt', 'approvalAmountThreshold', 'executiveApproverId', 'legalApproverId'] as const) await setSetting(k, after[k] as never);
    const changes = Object.fromEntries(Object.keys(after).filter((k) => JSON.stringify(after[k as keyof typeof after]) !== JSON.stringify(before[k as keyof typeof before])).map((k) => [k, { before: before[k as keyof typeof before], after: after[k as keyof typeof after] }]));
    await audit({ actorId: u.id, action: '設定変更', objectType: 'settings', objectId: null, objectLabel: '設定', detail: { changes } });
    return after;
  });
}
