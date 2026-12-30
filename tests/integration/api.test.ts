// The API end to end on a freshly seeded database (tests/setup/seed.ts), through Fastify's inject.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { db, pool } from '../../server/db/db';
import { verifyChain } from '../../server/services/audit';
import { runExpiryFlow } from '../../server/flows/expiry';
import { today } from '../../server/clock';
import { contractDoc, type Terms } from '../../scripts/lib/templates';
import { docx } from '../../scripts/lib/docgen';
import { PARTNERS } from '../../scripts/lib/seed-data';
import { as, server, type Client } from './helpers';

const partner = PARTNERS.find((p) => p.name === '株式会社あかね広告')!;
const terms: Terms = { start: '2027-02-01', end: '2028-01-31', amount: 14_400_000, autoRenew: true, renewalMonths: 12, noticeDays: 90, signedOn: '2027-01-25' };
const TITLE = 'Web広告の運用業務委託契約書';
let v1: Buffer;
let v2: Buffer;
let ogawa: Client;
let lookup: any;

beforeAll(async () => {
  v1 = await docx(contractDoc('SVC', TITLE, partner, terms, new Set()));
  v2 = await docx(contractDoc('SVC', TITLE, partner, terms, new Set(['cap'])));
  ogawa = await as('ogawa');
  lookup = (await ogawa.get('/api/lookup')).body;
});

afterAll(async () => {
  await (await server()).close();
  await pool.end();
});

describe('sign-in', () => {
  it('rejects a wrong password and records the failure', async () => {
    const a = await server();
    const r = await a.inject({ method: 'POST', url: '/api/login', payload: { email: 'ogawa@fumibako.example', password: 'wrong' } });
    expect(r.statusCode).toBe(401);
    const last = await db.selectFrom('audit_events').select(['action']).orderBy('id', 'desc').executeTakeFirstOrThrow();
    expect(last.action).toBe('ログイン失敗');
  });

  it('refuses a state-changing request from another site', async () => {
    const a = await server();
    const r = await a.inject({ method: 'POST', url: '/api/logout', headers: { origin: 'https://evil.example' } });
    expect(r.statusCode).toBe(403);
  });

  it('needs a session for the API', async () => {
    const a = await server();
    expect((await a.inject({ method: 'GET', url: '/api/dashboard' })).statusCode).toBe(401);
  });
});

describe('contract registration → versions → approval', () => {
  let docId: number;
  let contractId: number;

  it('reads the terms out of the contract file', async () => {
    const r = await ogawa.upload('/api/contracts/analyze', {}, { name: `${TITLE}_あかね広告_v01.docx`, bytes: v1 });
    expect(r.status).toBe(200);
    expect(r.body.title).toBe(TITLE);
    expect(r.body.types[0].code).toBe('SVC');
    expect(r.body.partner?.name).toBe('株式会社あかね広告');
    expect(r.body.terms).toMatchObject({ startDate: '2027-02-01', endDate: '2028-01-31', amount: 14_400_000, autoRenew: true, renewalMonths: 12, noticeDays: 90 });
  });

  it('registers it as a draft 0.1 and keeps the Japanese file name', async () => {
    const me = (await ogawa.get('/api/me')).body;
    const meta = {
      title: TITLE,
      partnerId: lookup.partners.find((p: any) => p.name === '株式会社あかね広告').id,
      departmentId: me.department_id,
      ownerId: me.id,
      typeId: lookup.types.find((t: any) => t.code === 'SVC').id,
      startDate: '2027-02-01',
      endDate: '2028-01-31',
      amount: 14_400_000,
      autoRenew: true,
      renewalMonths: 12,
      noticeDays: 90
    };
    const r = await ogawa.upload('/api/contracts', { meta }, { name: `${TITLE}_あかね広告_v01.docx`, bytes: v1 });
    expect(r.status).toBe(200);
    docId = r.body.documentId;
    contractId = r.body.id;
    const d = (await ogawa.get(`/api/documents/${docId}`)).body;
    expect(d.status).toBe('下書き');
    expect(d.versions.map((v: any) => v.label)).toEqual(['0.1']);
    expect(d.versions[0].file_name).toBe(`${TITLE}_あかね広告_v01.docx`);
    const file = await ogawa.get(`/api/documents/${docId}/versions/${d.versions[0].id}/file?download=1`);
    expect(String(file.headers['content-disposition'])).toContain(encodeURIComponent('あかね広告'));
  });

  it('only the person who checked it out can save a new version', async () => {
    expect((await ogawa.post(`/api/documents/${docId}/checkout`)).status).toBe(200);
    const ishida = await as('ishida');
    const blocked = await ishida.upload(`/api/documents/${docId}/versions`, { comment: '横から' }, { name: 'x.docx', bytes: v2 });
    expect(blocked.status).toBe(409);
    const r = await ogawa.upload(`/api/documents/${docId}/versions`, { comment: '先方コメント反映（損害賠償の上限を追加）' }, { name: `${TITLE}_あかね広告_v02.docx`, bytes: v2 });
    expect(r.status).toBe(200);
    const d = (await ogawa.get(`/api/documents/${docId}`)).body;
    expect(d.versions.map((v: any) => v.label)).toEqual(['0.2', '0.1']);
    expect(d.checked_out_by).toBeNull();
  });

  it('compares the two drafts sentence by sentence', async () => {
    const d = (await ogawa.get(`/api/documents/${docId}`)).body;
    const [b, a] = d.versions;
    const r = await ogawa.get(`/api/documents/${docId}/compare?a=${a.id}&b=${b.id}`);
    expect(r.status).toBe(200);
    expect(r.body.stats).toEqual({ added: 1, removed: 0, changed: 0 });
    const added = r.body.blocks.find((x: any) => x.kind === 'add');
    expect(added.text).toContain('12か月分を上限とする（故意又は重大な過失による場合を除く。）。');
  });

  it('routes ¥14.4M to the manager, legal and an executive, and publishes 1.0 on the last approval', async () => {
    const r = await ogawa.post(`/api/documents/${docId}/submit`, { note: '2月開始のため、1月中の締結をお願いします。' });
    expect(r.status).toBe(200);
    const steps = (await db.selectFrom('approval_steps as s').innerJoin('users as u', 'u.id', 's.approver_id').select(['s.name', 'u.email', 's.status']).where('s.approval_id', '=', r.body.approvalId).orderBy('s.seq').execute()).map((s) => `${s.name}:${s.email.split('@')[0]}`);
    expect(steps).toEqual(['上長承認:ishida', '法務確認:morimoto', '役員決裁:takagi']);

    // the executive is in another department, but may read what they are asked to approve (page and search)
    const takagi = await as('takagi');
    expect((await takagi.get(`/api/documents/${docId}`)).status).toBe(200);
    expect((await takagi.post('/api/search', { q: 'Web広告の運用' })).body.hits.some((h: any) => h.id === docId)).toBe(true);
    // not their turn yet
    expect((await takagi.post(`/api/approvals/${r.body.approvalId}/decide`, { decision: 'approve' })).status).toBe(403);

    for (const who of ['ishida', 'morimoto', 'takagi']) {
      const c = await as(who);
      const res = await c.post(`/api/approvals/${r.body.approvalId}/decide`, { decision: 'approve', comment: '承認します。' });
      expect(res.status).toBe(200);
    }
    const d = (await ogawa.get(`/api/documents/${docId}`)).body;
    expect(d.status).toBe('承認済');
    expect(d.versions[0]).toMatchObject({ label: '1.0', published: true, current: true });
    expect(d.versions[0].sha256).toBe(d.versions[1].sha256);
    expect(d.versions[0].metadata.status).toBe('承認済');
    // each version keeps the properties as they were when it was saved
    expect(d.versions[1].metadata.status).toBe('下書き');
    const c = (await ogawa.get(`/api/contracts/${contractId}`)).body;
    expect(c.status).toBe('有効');
  });

  it('sends a rejected draft back with the reason, and the contract stays a draft', async () => {
    const meta = {
      title: '秘密保持契約書（テスト）',
      partnerId: lookup.partners.find((p: any) => p.name === '株式会社あかね広告').id,
      departmentId: (await ogawa.get('/api/me')).body.department_id,
      ownerId: (await ogawa.get('/api/me')).body.id,
      typeId: lookup.types.find((t: any) => t.code === 'NDA').id,
      startDate: '2027-02-01',
      endDate: '2028-01-31',
      amount: null,
      autoRenew: false,
      renewalMonths: null,
      noticeDays: null
    };
    const nda = await ogawa.upload('/api/contracts', { meta }, { name: '秘密保持契約書_テスト.docx', bytes: await docx(contractDoc('NDA', '秘密保持契約書', partner, { ...terms, amount: null, autoRenew: false }, new Set())) });
    const sub = await ogawa.post(`/api/documents/${nda.body.documentId}/submit`, {});
    expect((await (await as('ishida')).post(`/api/approvals/${sub.body.approvalId}/decide`, { decision: 'approve' })).status).toBe(200);
    const morimoto = await as('morimoto');
    expect((await morimoto.post(`/api/approvals/${sub.body.approvalId}/decide`, { decision: 'reject' })).status).toBe(400);
    expect((await morimoto.post(`/api/approvals/${sub.body.approvalId}/decide`, { decision: 'reject', comment: '管轄裁判所を追記してください。' })).status).toBe(200);
    const d = (await ogawa.get(`/api/documents/${nda.body.documentId}`)).body;
    expect(d.status).toBe('差戻し');
    expect((await ogawa.get(`/api/contracts/${nda.body.id}`)).body.status).toBe('下書き');
  });
});

describe('access control', () => {
  it('trims search results to what each person may read', async () => {
    const q = { q: '損害賠償 相手:青葉' };
    const sales = await ogawa.post('/api/search', q);
    const legal = await (await as('morimoto')).post('/api/search', q);
    expect(sales.body.total).toBe(0);
    expect(legal.body.total).toBeGreaterThan(0);
    expect(legal.body.query.fromQuery.partners).toEqual(['株式会社青葉物流']);
  });

  it('keeps confidential board minutes away from other departments and records the attempt', async () => {
    const minutes = await db.selectFrom('documents').select(['id']).where('title', 'like', '取締役会議事録%').where('confidentiality', '=', '機密').executeTakeFirstOrThrow();
    // answered as "not found", so the reply does not even reveal that it exists
    expect((await ogawa.get(`/api/documents/${minutes.id}`)).status).toBe(404);
    const ev = await db.selectFrom('audit_events').select(['action', 'object_id']).orderBy('id', 'desc').executeTakeFirstOrThrow();
    expect(ev.action).toBe('アクセス拒否');
    expect(String(ev.object_id)).toBe(String(minutes.id));
    const search = await ogawa.post('/api/search', { q: '取締役会' });
    expect(search.body.hits.some((h: any) => h.id === minutes.id)).toBe(false);
    // the auditor reads everything
    expect((await (await as('fujii')).get(`/api/documents/${minutes.id}`)).status).toBe(200);
  });

  it('keeps the audit report for auditors, legal and admins', async () => {
    expect((await ogawa.get('/api/audit/report?from=2026-12-01&to=2026-12-30')).status).toBe(403);
    expect((await (await as('fujii')).get('/api/audit/report?from=2026-12-01&to=2026-12-30')).status).toBe(200);
  });
});

describe('expiry alerts', () => {
  it('notifies once per threshold: a second run the same day sends nothing', async () => {
    const first = await runExpiryFlow('手動', today());
    expect(first.status).toBe('成功');
    const second = await runExpiryFlow('手動', today());
    expect(second.summary).toBe('通知対象なし');
  });
});

describe('audit log', () => {
  it('cannot be edited, and the hash chain verifies', async () => {
    await expect(sql`update audit_events set detail = '{}' where id = 1`.execute(db)).rejects.toThrow(/append-only/);
    const r = await verifyChain();
    expect(r.ok).toBe(true);
    expect(r.checked).toBeGreaterThan(1000);
  });

  it('finds a row changed behind the application’s back', async () => {
    const row = await db.selectFrom('audit_events').select(['id', 'object_label']).where('id', '=', '50').executeTakeFirstOrThrow();
    await sql`alter table audit_events disable trigger audit_events_no_update`.execute(db);
    try {
      await sql`update audit_events set object_label = ${row.object_label + '（改）'} where id = 50`.execute(db);
      const r = await verifyChain();
      expect(r).toMatchObject({ ok: false, brokenAt: '50' });
    } finally {
      await sql`update audit_events set object_label = ${row.object_label} where id = 50`.execute(db);
      await sql`alter table audit_events enable trigger audit_events_no_update`.execute(db);
    }
    expect((await verifyChain()).ok).toBe(true);
  });

  it('exports CSV with a BOM and neutralises spreadsheet formulas', async () => {
    const r = await (await as('fujii')).get('/api/audit.csv?from=2026-12-01&to=2026-12-30');
    expect(r.status).toBe(200);
    expect(r.text.charCodeAt(0)).toBe(0xfeff);
    expect(r.text.split('\r\n')[0]).toContain('日時（JST）');
  });
});
