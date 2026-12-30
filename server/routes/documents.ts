import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { z } from 'zod';
import { describePrincipal, effectiveLevel, LEVEL_LABEL } from '../../shared/acl.js';
import { dayOf } from '../../shared/dates.js';
import { disposition as retentionState, describeLabel } from '../../shared/retention.js';
import { diffStats, diffText } from '../../shared/textdiff.js';
import { compareDesc, isDraft, label } from '../../shared/versions.js';
import { me } from '../auth.js';
import { today } from '../clock.js';
import { db } from '../db/db.js';
import { grantsOf, HttpError, readable, readableLibraries, requireDocument, subject } from '../services/access.js';
import { approvalsOf, cancelApproval, decide, submitForApproval } from '../services/approvals.js';
import {
  addVersion,
  checkOut,
  createDocument,
  discardCheckOut,
  moveToTrash,
  restoreFromTrash,
  restoreVersion,
  setLegalHold,
  setPermissions,
  updateMetadata,
  versionFile
} from '../services/documents.js';
import { docxHtml } from '../services/extract.js';
import { disposition, id, json, parse, readForm } from './util.js';

const CONF = z.enum(['公開', '社内', '機密']);
const LEVEL = z.enum(['read', 'edit', 'manage']);

async function names() {
  const [users, depts] = await Promise.all([db.selectFrom('users').select(['id', 'name']).execute(), db.selectFrom('departments').select(['id', 'name']).execute()]);
  return { users: new Map(users.map((u) => [u.id, u.name])), depts: new Map(depts.map((d) => [d.id, d.name])) };
}

export async function documentRoutes(app: FastifyInstance) {
  app.get('/api/libraries', async (req) => {
    const u = me(req);
    const levels = await readableLibraries(u);
    const libs = await db.selectFrom('libraries as l').leftJoin('departments as d', 'd.id', 'l.department_id').select(['l.id', 'l.code', 'l.name', 'l.description', 'd.name as department']).orderBy('l.id').execute();
    const counts = await db
      .selectFrom('documents')
      .select(['library_id', sql<number>`count(*)::int`.as('n')])
      .where('deleted_at', 'is', null)
      .where(readable(u))
      .groupBy('library_id')
      .execute();
    return libs.filter((l) => levels.has(l.id)).map((l) => ({ ...l, level: levels.get(l.id), count: counts.find((c) => c.library_id === l.id)?.n ?? 0 }));
  });

  app.get('/api/documents', async (req) => {
    const u = me(req);
    const q = parse(
      z.object({
        library: z.coerce.number().int().optional(),
        type: z.coerce.number().int().optional(),
        status: z.string().optional(),
        q: z.string().optional(),
        mine: z.string().optional(),
        trash: z.string().optional(),
        sort: z.enum(['updated', 'title', 'created']).default('updated'),
        page: z.coerce.number().int().min(1).default(1)
      }),
      req.query
    );
    const per = 50;
    let base = db
      .selectFrom('documents')
      .innerJoin('document_types as t', 't.id', 'documents.type_id')
      .innerJoin('departments as dep', 'dep.id', 'documents.department_id')
      .innerJoin('libraries as l', 'l.id', 'documents.library_id')
      .leftJoin('partners as p', 'p.id', 'documents.partner_id')
      .leftJoin('versions as v', 'v.id', 'documents.current_version_id')
      .leftJoin('users as co', 'co.id', 'documents.checked_out_by')
      .leftJoin('users as m', 'm.id', 'v.created_by')
      .where(readable(u))
      .where('documents.deleted_at', q.trash ? 'is not' : 'is', null);
    if (q.library) base = base.where('documents.library_id', '=', q.library);
    if (q.type) base = base.where('documents.type_id', '=', q.type);
    if (q.status) base = base.where('documents.status', '=', q.status as never);
    if (q.mine) base = base.where('documents.checked_out_by', '=', u.id);
    if (q.q?.trim()) base = base.where('documents.title', 'ilike', `%${q.q.trim().replace(/[%_\\]/g, '\\$&')}%`);
    const total = (await base.select(sql<number>`count(*)::int`.as('n')).executeTakeFirstOrThrow()).n;
    const rows = await base
      .select([
        'documents.id', 'documents.title', 'documents.status', 'documents.confidentiality', 'documents.updated_at', 'documents.created_at', 'documents.checked_out_at', 'documents.legal_hold', 'documents.permission_mode', 'documents.deleted_at',
        't.name as type', 'dep.name as department', 'l.name as library', 'p.name as partner', 'v.major', 'v.minor', 'v.file_name', 'co.name as checkedOutBy', 'm.name as modifiedBy'
      ])
      .orderBy(q.sort === 'title' ? 'documents.title' : q.sort === 'created' ? 'documents.created_at' : 'documents.updated_at', q.sort === 'title' ? 'asc' : 'desc')
      .orderBy('documents.id', 'desc')
      .limit(per)
      .offset((q.page - 1) * per)
      .execute();
    return { total, page: q.page, pages: Math.max(1, Math.ceil(total / per)), rows: rows.map((r) => ({ ...r, version: r.major === null ? '' : label({ major: r.major, minor: r.minor! }) })) };
  });

  app.post('/api/documents', async (req) => {
    const u = me(req);
    const { fields, file } = await readForm(req);
    if (!file) throw new HttpError(400, 'ファイルを添付してください');
    const meta = parse(
      z.object({
        libraryId: z.number().int(),
        typeId: z.number().int(),
        title: z.string().trim().min(1, 'タイトルを入力してください').max(200),
        description: z.string().max(2000).default(''),
        partnerId: z.number().int().nullable().default(null),
        confidentiality: CONF.default('社内'),
        tags: z.array(z.string().max(30)).max(12).default([]),
        comment: z.string().max(500).default('')
      }),
      json(fields, 'meta')
    );
    const levels = await readableLibraries(u);
    const lvl = levels.get(meta.libraryId);
    if (lvl !== 'edit' && lvl !== 'manage') throw new HttpError(403, 'このライブラリに登録する権限がありません');
    const lib = await db.selectFrom('libraries').select(['department_id']).where('id', '=', meta.libraryId).executeTakeFirstOrThrow();
    return createDocument(u, { ...meta, departmentId: lib.department_id ?? u.department_id }, file);
  });

  app.get('/api/documents/:id', async (req) => {
    const u = me(req);
    const { doc, level } = await requireDocument(u, id((req.params as { id: string }).id), 'read');
    const [info, versions, own, approvals, events, n] = await Promise.all([
      db
        .selectFrom('documents as d')
        .innerJoin('document_types as t', 't.id', 'd.type_id')
        .innerJoin('retention_labels as r', 'r.id', 't.retention_label_id')
        .innerJoin('departments as dep', 'dep.id', 'd.department_id')
        .innerJoin('libraries as l', 'l.id', 'd.library_id')
        .innerJoin('users as c', 'c.id', 'd.created_by')
        .leftJoin('partners as p', 'p.id', 'd.partner_id')
        .leftJoin('users as co', 'co.id', 'd.checked_out_by')
        .select([
          't.name as type', 't.code as typeCode', 't.requires_approval', 't.is_contract', 'r.name as retention', 'r.basis', 'r.years', 'r.action',
          'dep.name as department', 'l.name as library', 'l.id as libraryId', 'c.name as createdBy', 'p.name as partner', 'p.id as partnerId', 'co.name as checkedOutBy'
        ])
        .where('d.id', '=', doc.id)
        .executeTakeFirstOrThrow(),
      db
        .selectFrom('versions as v')
        .innerJoin('users as m', 'm.id', 'v.created_by')
        .innerJoin('blobs as b', 'b.sha256', 'v.sha256')
        .select(['v.id', 'v.major', 'v.minor', 'v.file_name', 'v.sha256', 'v.comment', 'v.metadata', 'v.created_at', 'm.name as modifiedBy', 'b.size', 'b.mime'])
        .where('v.document_id', '=', doc.id)
        .execute(),
      db.selectFrom('document_permissions').select(['principal', 'level']).where('document_id', '=', doc.id).execute(),
      approvalsOf(doc.id),
      db
        .selectFrom('audit_events as e')
        .leftJoin('users as a', 'a.id', 'e.actor_id')
        .select(['e.id', 'e.at', 'e.action', 'e.detail', 'a.name as actor'])
        .where('e.object_type', '=', 'document')
        .where('e.object_id', '=', doc.id)
        .orderBy('e.id', 'desc')
        .limit(200)
        .execute(),
      names()
    ]);
    const contract = doc.contract_id
      ? await db.selectFrom('contracts').select(['id', 'number', 'title', 'status', 'start_date', 'end_date', 'amount', 'auto_renew', 'notice_days']).where('id', '=', doc.contract_id).executeTakeFirst()
      : null;
    const grants = await grantsOf(doc);
    const created = dayOf(new Date(doc.created_at));
    const ret = retentionState({ name: info.retention, basis: info.basis, years: info.years, action: info.action }, created, contract ? { endDate: contract.end_date, status: contract.status } : null, doc.legal_hold, today());
    versions.sort(compareDesc);
    return {
      ...doc,
      ...info,
      level,
      contract,
      versions: versions.map((v) => ({ ...v, label: label(v), draft: isDraft(v), current: v.id === doc.current_version_id, published: v.id === doc.published_version_id })),
      permissions: {
        mode: doc.permission_mode,
        grants: grants.map((g) => ({ ...g, name: describePrincipal(g.principal, n), levelLabel: LEVEL_LABEL[g.level] })),
        own: own.length,
        // people on an approval route read the document for as long as it exists
        approvers: [...new Set(approvals.flatMap((a) => a.steps.map((s) => s.approver_id)))].map((uid) => n.users.get(uid) ?? '').filter(Boolean),
        me: effectiveLevel(subject(u), grants)
      },
      approvals,
      retention: { label: info.retention, describe: describeLabel({ name: info.retention, basis: info.basis, years: info.years, action: info.action }), ...ret },
      events
    };
  });

  app.patch('/api/documents/:id', async (req) => {
    const u = me(req);
    const patch = parse(
      z.object({
        title: z.string().max(200).optional(),
        description: z.string().max(2000).optional(),
        typeId: z.number().int().optional(),
        partnerId: z.number().int().nullable().optional(),
        confidentiality: CONF.optional(),
        tags: z.array(z.string().max(30)).max(12).optional()
      }),
      req.body
    );
    await updateMetadata(u, id((req.params as { id: string }).id), patch);
    return { ok: true };
  });

  app.post('/api/documents/:id/versions', async (req) => {
    const u = me(req);
    const { fields, file } = await readForm(req);
    if (!file) throw new HttpError(400, 'ファイルを添付してください');
    const comment = parse(z.string().trim().min(1, '変更内容を入力してください').max(500), fields.comment);
    const kind = fields.kind === 'major' ? 'major' : 'minor';
    return addVersion(u, id((req.params as { id: string }).id), file, comment, kind);
  });

  const action = (path: string, fn: (u: ReturnType<typeof me>, docId: number, body: Record<string, unknown>) => Promise<unknown>) =>
    app.post(`/api/documents/:id/${path}`, async (req) => {
      const u = me(req);
      return (await fn(u, id((req.params as { id: string }).id), (req.body ?? {}) as Record<string, unknown>)) ?? { ok: true };
    });

  action('checkout', (u, d) => checkOut(u, d));
  action('discard-checkout', (u, d) => discardCheckOut(u, d));
  action('restore', (u, d, b) => restoreVersion(u, d, id(b.versionId)));
  action('trash', (u, d) => moveToTrash(u, d));
  action('untrash', (u, d) => restoreFromTrash(u, d));
  action('hold', (u, d, b) => setLegalHold(u, d, parse(z.boolean(), b.hold), parse(z.string().max(500).default(''), b.reason)));
  action('submit', (u, d, b) => submitForApproval(u, d, parse(z.string().max(500).default(''), b.note)));

  app.put('/api/documents/:id/permissions', async (req) => {
    const u = me(req);
    const b = parse(z.object({ mode: z.enum(['inherit', 'unique']), grants: z.array(z.object({ principal: z.string().regex(/^(all|user:\d+|dept:\d+|role:(admin|legal|manager|member|auditor))$/), level: LEVEL })).max(50) }), req.body);
    await setPermissions(u, id((req.params as { id: string }).id), b.mode, b.grants);
    return { ok: true };
  });

  app.get('/api/documents/:id/versions/:vid/file', async (req, reply) => {
    const u = me(req);
    const p = req.params as { id: string; vid: string };
    const download = (req.query as { download?: string }).download === '1';
    const f = await versionFile(u, id(p.id), id(p.vid), download ? 'ダウンロード' : '表示');
    return reply
      .header('Content-Type', f.mime)
      .header('Content-Disposition', disposition(download ? 'attachment' : 'inline', f.file_name))
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'private, no-store')
      .send(f.bytes);
  });

  /** What the preview pane shows: PDF pages are drawn in the browser; Word files as cleaned-up HTML. */
  app.get('/api/documents/:id/versions/:vid/preview', async (req) => {
    const u = me(req);
    const p = req.params as { id: string; vid: string };
    const f = await versionFile(u, id(p.id), id(p.vid), '表示');
    if (f.mime === 'application/pdf') return { kind: 'pdf' };
    if (f.mime.includes('wordprocessingml')) return { kind: 'html', html: await docxHtml(f.bytes) };
    if (f.mime.startsWith('text/')) return { kind: 'text', text: f.bytes.toString('utf8').slice(0, 200_000) };
    if (f.mime.startsWith('image/')) return { kind: 'image' };
    return { kind: 'none' };
  });

  app.get('/api/documents/:id/compare', async (req) => {
    const u = me(req);
    const docId = id((req.params as { id: string }).id);
    await requireDocument(u, docId, 'read');
    const q = parse(z.object({ a: z.coerce.number().int(), b: z.coerce.number().int() }), req.query);
    const vs = await db.selectFrom('versions').select(['id', 'major', 'minor', 'text_content', 'metadata', 'file_name', 'sha256', 'created_at']).where('document_id', '=', docId).where('id', 'in', [q.a, q.b]).execute();
    const a = vs.find((v) => v.id === q.a);
    const b = vs.find((v) => v.id === q.b);
    if (!a || !b) throw new HttpError(404, '版が見つかりません');
    const blocks = diffText(a.text_content, b.text_content);
    const keys = [...new Set([...Object.keys(a.metadata), ...Object.keys(b.metadata)])];
    const meta = keys.filter((k) => JSON.stringify(a.metadata[k]) !== JSON.stringify(b.metadata[k])).map((k) => ({ key: k, before: a.metadata[k] ?? null, after: b.metadata[k] ?? null }));
    return {
      a: { id: a.id, label: label(a), file: a.file_name, at: a.created_at },
      b: { id: b.id, label: label(b), file: b.file_name, at: b.created_at },
      sameFile: a.sha256 === b.sha256,
      blocks,
      stats: diffStats(blocks),
      meta
    };
  });

  app.get('/api/approvals', async (req) => {
    const u = me(req);
    const base = db
      .selectFrom('approval_steps as s')
      .innerJoin('approvals as a', 'a.id', 's.approval_id')
      .innerJoin('documents as d', 'd.id', 'a.document_id')
      .innerJoin('document_types as t', 't.id', 'd.type_id')
      .innerJoin('users as r', 'r.id', 'a.requested_by')
      .innerJoin('versions as v', 'v.id', 'a.version_id')
      .leftJoin('contracts as c', 'c.id', 'd.contract_id')
      .select([
        's.id as stepId', 's.name as step', 's.reason', 's.status as stepStatus', 's.decided_at', 's.comment', 'a.id', 'a.status', 'a.requested_at', 'a.note',
        'd.id as documentId', 'd.title', 'd.confidentiality', 't.name as type', 'r.name as requester', 'v.major', 'v.minor', 'c.amount', 'c.number as contractNumber'
      ]);
    const [pending, decided, mine] = await Promise.all([
      base.where('s.approver_id', '=', u.id).where('s.status', '=', '承認待ち').orderBy('a.requested_at').execute(),
      base.where('s.approver_id', '=', u.id).where('s.status', 'in', ['承認', '却下']).orderBy('s.decided_at', 'desc').limit(10).execute(),
      db
        .selectFrom('approvals as a')
        .innerJoin('documents as d', 'd.id', 'a.document_id')
        .innerJoin('versions as v', 'v.id', 'a.version_id')
        .select(['a.id', 'a.status', 'a.requested_at', 'a.decided_at', 'd.id as documentId', 'd.title', 'v.major', 'v.minor'])
        .where('a.requested_by', '=', u.id)
        .orderBy('a.id', 'desc')
        .limit(10)
        .execute()
    ]);
    const steps = mine.length
      ? await db.selectFrom('approval_steps as s').innerJoin('users as u', 'u.id', 's.approver_id').select(['s.approval_id', 's.seq', 's.name', 's.status', 'u.name as approver']).where('s.approval_id', 'in', mine.map((m) => m.id)).orderBy('s.seq').execute()
      : [];
    const v = <T extends { major: number; minor: number }>(r: T) => ({ ...r, version: label(r) });
    return { pending: pending.map(v), decided: decided.map(v), mine: mine.map((m) => ({ ...v(m), steps: steps.filter((s) => s.approval_id === m.id) })) };
  });

  app.post('/api/approvals/:id/decide', async (req) => {
    const u = me(req);
    const b = parse(z.object({ decision: z.enum(['approve', 'reject']), comment: z.string().max(1000).default('') }), req.body);
    return decide(u, id((req.params as { id: string }).id), b.decision, b.comment);
  });

  app.post('/api/approvals/:id/cancel', async (req) => {
    await cancelApproval(me(req), id((req.params as { id: string }).id));
    return { ok: true };
  });
}
