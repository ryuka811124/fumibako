// Fills the database with the sample company: people, libraries, about 165 contracts with their draft
// histories and approvals, other documents, alert and flow history, and an audit trail. Then indexes everything.
// Everything is generated from a fixed random seed relative to "today", so every run gives the same data.
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { routeApproval } from '../shared/approval.js';
import { alertKey, dueAlerts } from '../shared/contracts.js';
import { addDays, addMonths, type Day } from '../shared/dates.js';
import { label, type VersionNo } from '../shared/versions.js';
import { hashPassword } from '../server/auth.js';
import { today } from '../server/clock.js';
import { config } from '../server/config.js';
import { db, migrate, pool, resetSchema } from '../server/db/db.js';
import type { Confidentiality, ContractStatus, DocMetadata, DocStatus } from '../server/db/types.js';
import { auditBatch, type AuditInput } from '../server/services/audit.js';
import { reindexAll } from '../server/services/search.js';
import { putBlob } from '../server/services/storage.js';
import { docx, pdf, plain, type Doc } from './lib/docgen.js';
import { DEPARTMENTS, DEPT_LIBRARY, OWN, PARTNERS, POLICIES, RETENTION, TYPES, USERS, type DeptCode, type SeedPartner, type TypeCode } from './lib/seed-data.js';
import { contractDoc, EDIT_LABEL, EDITS_BY_TYPE, memoDoc, minutesDoc, poDoc, policyDoc, reportDoc, sowDoc, type Edit, type Terms } from './lib/templates.js';

const T = today();
let s = 20261230;
const rnd = () => {
  s |= 0;
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const pick = <X>(xs: readonly X[]): X => xs[Math.floor(rnd() * xs.length)];
const chance = (p: number) => rnd() < p;

const weekday = (d: Day) => new Date(`${d}T00:00:00Z`).getUTCDay();
/** The nearest working day on or before d. */
const work = (d: Day): Day => (weekday(d) === 0 ? addDays(d, -2) : weekday(d) === 6 ? addDays(d, -1) : d);
const at = (d: Day, h: number, m = int(0, 59)) => new Date(`${d}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}+09:00`);
const busy = (d: Day) => at(work(d), int(9, 17));
const yenText = (n: number) => `¥${n.toLocaleString('ja-JP')}`;

const events: AuditInput[] = [];
const ev = (e: AuditInput) => events.push(e);

// ------------------------------------------------------------------ base tables
async function base() {
  await resetSchema();
  await migrate();
  await rm(path.join(config.varDir, 'blobs'), { recursive: true, force: true });

  const depts = await db.insertInto('departments').values(DEPARTMENTS.map((d) => ({ code: d.code, name: d.name }))).returning(['id', 'code', 'name']).execute();
  const deptId = Object.fromEntries(depts.map((d) => [d.code, d.id])) as Record<DeptCode, number>;
  const deptName = Object.fromEntries(depts.map((d) => [d.code, d.name])) as Record<DeptCode, string>;

  const hash = await hashPassword('fumibako-demo');
  const userId: Record<string, number> = {};
  for (const u of USERS) {
    const r = await db
      .insertInto('users')
      .values({ email: u.email, name: u.name, kana: u.kana, department_id: deptId[u.dept], title: u.title, role: u.role, manager_id: u.manager ? userId[u.manager] : null, password_hash: hash, created_at: new Date('2018-04-01T09:00:00+09:00') })
      .returning('id')
      .executeTakeFirstOrThrow();
    userId[u.key] = r.id;
  }

  const labels = await db.insertInto('retention_labels').values(RETENTION.map((r) => ({ ...r }))).returning(['id', 'code']).execute();
  const labelId = Object.fromEntries(labels.map((l) => [l.code, l.id]));
  const types = await db
    .insertInto('document_types')
    .values(TYPES.map((t, i) => ({ code: t.code, name: t.name, retention_label_id: labelId[t.label], requires_approval: t.approval, is_contract: t.contract, sort: i })))
    .returning(['id', 'code', 'name'])
    .execute();
  const typeId = Object.fromEntries(types.map((t) => [t.code, t.id])) as Record<TypeCode, number>;

  const managerOf: Record<DeptCode, string> = { KIKAKU: 'takagi', SALES: 'ishida', PROC: 'kato', LOGI: 'yamamoto', IT: 'hayashi', GA: 'matsuda', LEGAL: 'matsui', AUDIT: 'fujii' };
  const libId = {} as Record<DeptCode | 'POLICY' | 'BOARD', number>;
  for (const code of Object.keys(DEPT_LIBRARY) as DeptCode[]) {
    const l = DEPT_LIBRARY[code];
    const r = await db.insertInto('libraries').values({ code: l.code, name: l.name, description: l.description, department_id: deptId[code] }).returning('id').executeTakeFirstOrThrow();
    libId[code] = r.id;
    const grants =
      code === 'LEGAL'
        ? [{ principal: 'role:legal', level: 'edit' as const }, { principal: `user:${userId.matsui}`, level: 'manage' as const }]
        : code === 'AUDIT'
          ? [{ principal: `dept:${deptId.AUDIT}`, level: 'edit' as const }, { principal: `user:${userId.fujii}`, level: 'manage' as const }, { principal: `user:${userId.takagi}`, level: 'read' as const }]
          : [{ principal: `dept:${deptId[code]}`, level: 'edit' as const }, { principal: 'role:legal', level: 'edit' as const }, { principal: `user:${userId[managerOf[code]]}`, level: 'manage' as const }];
    await db.insertInto('library_permissions').values(grants.map((g) => ({ library_id: r.id, ...g }))).execute();
  }
  const pol = await db.insertInto('libraries').values({ code: 'LIB-POLICY', name: '全社規程・様式', description: '全社員が参照する規程と様式', department_id: deptId.GA }).returning('id').executeTakeFirstOrThrow();
  libId.POLICY = pol.id;
  await db
    .insertInto('library_permissions')
    .values([
      { library_id: pol.id, principal: 'all', level: 'read' },
      { library_id: pol.id, principal: `dept:${deptId.GA}`, level: 'edit' },
      { library_id: pol.id, principal: 'role:legal', level: 'edit' },
      { library_id: pol.id, principal: `user:${userId.matsuda}`, level: 'manage' }
    ])
    .execute();
  const board = await db.insertInto('libraries').values({ code: 'LIB-BOARD', name: '取締役会・機密', description: '取締役会の資料と議事録（機密）', department_id: deptId.KIKAKU }).returning('id').executeTakeFirstOrThrow();
  libId.BOARD = board.id;
  await db
    .insertInto('library_permissions')
    .values([
      { library_id: board.id, principal: `user:${userId.takagi}`, level: 'manage' },
      { library_id: board.id, principal: `user:${userId.yoshida}`, level: 'edit' },
      { library_id: board.id, principal: `user:${userId.matsui}`, level: 'read' }
    ])
    .execute();

  const partnerId: Record<string, number> = {};
  for (const p of PARTNERS) {
    const r = await db.insertInto('partners').values({ name: p.name, kana: p.kana, industry: p.industry, address: p.address, created_at: new Date('2018-04-01T09:00:00+09:00') }).returning('id').executeTakeFirstOrThrow();
    partnerId[p.name] = r.id;
  }

  await db
    .insertInto('settings')
    .values([
      { key: 'legalApproverId', value: JSON.stringify(userId.morimoto) },
      { key: 'executiveApproverId', value: JSON.stringify(userId.takagi) },
      { key: 'ownCompany', value: JSON.stringify(OWN) }
    ])
    .execute();
  return { deptId, deptName, userId, typeId, libId, partnerId, managerOf };
}

type Ctx = Awaited<ReturnType<typeof base>>;
const usersOf = (dept: DeptCode) => USERS.filter((u) => u.dept === dept && u.role !== 'admin');

// ------------------------------------------------------------------ documents and versions
interface VersionPlan {
  doc: Doc;
  format: 'pdf' | 'docx';
  fileName: string;
  comment: string;
  by: string;
  at: Date;
  no: VersionNo;
  /** Same file as the previous version (publishing an approved draft). */
  reuse?: boolean;
}

interface ApprovalPlan {
  /** Index into versions of the draft that was submitted. */
  draft: number;
  requester: string;
  requestedAt: Date;
  steps: { name: string; approver: string; reason: string; status: '承認' | '却下' | '承認待ち' | '待機' | 'スキップ'; comment: string; at: Date | null }[];
  status: '承認' | '却下' | '進行中';
  decidedAt: Date | null;
  note: string;
}

interface DocPlan {
  lib: keyof Ctx['libId'];
  type: TypeCode;
  title: string;
  description: string;
  dept: DeptCode;
  partner: SeedPartner | null;
  contractId: number | null;
  contractNumber: string | null;
  contractTerms?: { start: Day; end: Day | null; amount: number | null; status: ContractStatus };
  conf: Confidentiality;
  tags: string[];
  createdBy: string;
  versions: VersionPlan[];
  approvals: ApprovalPlan[];
  status: DocStatus;
  unique?: { principal: string; level: 'read' | 'edit' | 'manage' }[];
  legalHold?: { by: string; at: Date; reason: string };
  checkedOut?: { by: string; at: Date };
}

const MIME = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
const fileCache = new Map<Doc, { sha: string; size: number }>();

async function insertDoc(c: Ctx, p: DocPlan): Promise<number> {
  const typeName = TYPES.find((t) => t.code === p.type)!.name;
  const createdAt = p.versions[0].at;
  const last = p.versions[p.versions.length - 1].at;
  const d = await db
    .insertInto('documents')
    .values({
      library_id: c.libId[p.lib],
      type_id: c.typeId[p.type],
      contract_id: p.contractId,
      partner_id: p.partner ? c.partnerId[p.partner.name] : null,
      department_id: c.deptId[p.dept],
      title: p.title,
      description: p.description,
      confidentiality: p.conf,
      tags: p.tags,
      permission_mode: p.unique ? 'unique' : 'inherit',
      status: p.status,
      legal_hold: Boolean(p.legalHold),
      checked_out_by: p.checkedOut ? c.userId[p.checkedOut.by] : null,
      checked_out_at: p.checkedOut?.at ?? null,
      created_by: c.userId[p.createdBy],
      created_at: createdAt,
      updated_at: p.checkedOut && p.checkedOut.at > last ? p.checkedOut.at : last
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  if (p.unique) await db.insertInto('document_permissions').values(p.unique.map((g) => ({ document_id: d.id, ...g }))).execute();

  const meta = (status: DocStatus): DocMetadata => ({
    title: p.title,
    type: typeName,
    department: c.deptName[p.dept],
    partner: p.partner?.name ?? null,
    contract: p.contractNumber,
    confidentiality: p.conf,
    tags: p.tags,
    description: p.description,
    status,
    ...(p.contractTerms ? { contractStart: p.contractTerms.start, contractEnd: p.contractTerms.end, amount: p.contractTerms.amount, contractStatus: p.contractTerms.status } : {})
  });

  const ids: number[] = [];
  let published: number | null = null;
  for (const [i, v] of p.versions.entries()) {
    let f = fileCache.get(v.doc);
    if (!f) {
      const bytes = v.format === 'pdf' ? await pdf(v.doc, v.at) : await docx(v.doc);
      f = { sha: await putBlob(bytes, MIME[v.format]), size: bytes.byteLength };
      fileCache.set(v.doc, f);
    }
    const draft = v.no.minor !== 0;
    const status: DocStatus = draft ? (i === p.versions.length - 1 ? p.status : '下書き') : '承認済';
    const r = await db
      .insertInto('versions')
      .values({ document_id: d.id, major: v.no.major, minor: v.no.minor, file_name: v.fileName, sha256: f.sha, text_content: plain(v.doc), comment: v.comment, metadata: JSON.stringify(meta(status)), created_by: c.userId[v.by], created_at: v.at })
      .returning('id')
      .executeTakeFirstOrThrow();
    ids.push(r.id);
    if (!draft) published = r.id;
    const actor = c.userId[v.by];
    if (i === 0) ev({ at: v.at, actorId: actor, action: '登録', objectType: 'document', objectId: d.id, objectLabel: p.title, detail: { version: label(v.no), file: v.fileName, sha256: f.sha } });
    else if (v.reuse) ev({ at: v.at, actorId: actor, action: '版の発行', objectType: 'document', objectId: d.id, objectLabel: p.title, detail: { from: label(p.versions[i - 1].no), version: label(v.no), sha256: f.sha } });
    else {
      ev({ at: new Date(v.at.getTime() - int(20, 180) * 60_000), actorId: actor, action: 'チェックアウト', objectType: 'document', objectId: d.id, objectLabel: p.title });
      ev({ at: v.at, actorId: actor, action: '新しい版', objectType: 'document', objectId: d.id, objectLabel: p.title, detail: { version: label(v.no), file: v.fileName, sha256: f.sha, comment: v.comment } });
    }
  }
  await db.updateTable('documents').set({ current_version_id: ids[ids.length - 1], published_version_id: published }).where('id', '=', d.id).execute();
  if (p.unique) ev({ at: new Date(createdAt.getTime() + 60_000), actorId: c.userId[p.createdBy], action: '権限変更', objectType: 'document', objectId: d.id, objectLabel: p.title, detail: { mode: 'unique', after: p.unique } });
  if (p.checkedOut) ev({ at: p.checkedOut.at, actorId: c.userId[p.checkedOut.by], action: 'チェックアウト', objectType: 'document', objectId: d.id, objectLabel: p.title });
  if (p.legalHold) ev({ at: p.legalHold.at, actorId: c.userId[p.legalHold.by], action: 'リーガルホールド設定', objectType: 'document', objectId: d.id, objectLabel: p.title, detail: { reason: p.legalHold.reason } });

  for (const a of p.approvals) {
    const ap = await db
      .insertInto('approvals')
      .values({ document_id: d.id, version_id: ids[a.draft], status: a.status, requested_by: c.userId[a.requester], requested_at: a.requestedAt, decided_at: a.decidedAt, note: a.note })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('approval_steps')
      .values(a.steps.map((st, i) => ({ approval_id: ap.id, seq: i + 1, name: st.name, approver_id: c.userId[st.approver], reason: st.reason, status: st.status, comment: st.comment, decided_at: st.at })))
      .execute();
    const vlabel = label(p.versions[a.draft].no);
    ev({ at: a.requestedAt, actorId: c.userId[a.requester], action: '承認申請', objectType: 'document', objectId: d.id, objectLabel: p.title, detail: { version: vlabel, route: a.steps.map((st) => `${st.name}:${USERS.find((u) => u.key === st.approver)!.name}`), note: a.note } });
    for (const st of a.steps)
      if (st.at && (st.status === '承認' || st.status === '却下'))
        ev({ at: st.at, actorId: c.userId[st.approver], action: st.status === '承認' ? '承認' : '差戻し', objectType: 'document', objectId: d.id, objectLabel: p.title, detail: { step: st.name, version: vlabel, comment: st.comment } });
    flowEvents.push({ at: a.requestedAt, by: a.requester, title: p.title, steps: a.steps, why: [TYPES.find((t) => t.code === p.type)!.contract ? '契約書' : typeName, p.conf, p.contractTerms?.amount != null ? yenText(p.contractTerms.amount) : null].filter(Boolean).join('・') });
  }
  return d.id;
}

const flowEvents: { at: Date; by: string; title: string; steps: ApprovalPlan['steps']; why: string }[] = [];

/** The approvers of a request, as the app decides them. */
function route(c: Ctx, requester: string, isContract: boolean, confidential: boolean, amount: number | null) {
  const me = USERS.find((u) => u.key === requester)!;
  const mgr = me.manager ? USERS.find((u) => u.key === me.manager)! : null;
  const byId = Object.fromEntries(Object.entries(c.userId).map(([k, v]) => [v, k]));
  return routeApproval({
    requesterId: c.userId[requester],
    requesterManagerId: mgr ? c.userId[mgr.key] : null,
    managerOfManagerId: mgr?.manager ? c.userId[mgr.manager] : null,
    isContract,
    confidential,
    amount,
    legalApproverId: c.userId.morimoto,
    executiveApproverId: c.userId.takagi,
    amountThreshold: 10_000_000
  }).map((s) => ({ ...s, approver: byId[s.approverId] }));
}

const OK_COMMENTS = ['', '', '確認しました。', '問題ありません。', '承認します。', '内容を確認しました。締結手続を進めてください。'];
const LEGAL_COMMENTS = ['', '条項を確認しました。', '標準書式との差分を確認済みです。', '修正後の条項で問題ありません。'];

/** Approved approval (and optionally one rejection before it) between two moments. */
function approvalHistory(c: Ctx, draftIndex: number, requester: string, from: Date, to: Date, isContract: boolean, conf: boolean, amount: number | null, note = ''): ApprovalPlan {
  const r = route(c, requester, isContract, conf, amount);
  const span = to.getTime() - from.getTime();
  return {
    draft: draftIndex,
    requester,
    requestedAt: from,
    steps: r.map((st, i) => ({
      name: st.name,
      approver: st.approver,
      reason: st.reason,
      status: '承認',
      comment: st.name.includes('法務') ? pick(LEGAL_COMMENTS) : pick(OK_COMMENTS),
      at: new Date(from.getTime() + (span * (i + 1)) / r.length - int(1, 30) * 60_000)
    })),
    status: '承認',
    decidedAt: new Date(from.getTime() + span - int(1, 30) * 60_000),
    note
  };
}

// ------------------------------------------------------------------ contracts
interface ContractPlan {
  partner: SeedPartner;
  type: TypeCode;
  dept: DeptCode;
  owner: string;
  title: string;
  start: Day;
  end: Day | null;
  amount: number | null;
  autoRenew: boolean;
  renewalMonths: number | null;
  noticeDays: number | null;
  status: ContractStatus;
  signedOn: Day;
  renewals: Day[];
  /** 'docx' with drafts, or a signed PDF registered after signing. */
  format: 'docx' | 'pdf';
  pending?: 'draft' | 'approval';
  terminatedOn?: Day;
  product?: string;
  hold?: boolean;
}

const PRODUCTS: Record<string, string> = {
  北斗システム株式会社: '販売管理システム「HOKUTO-SALES」',
  銀河ソフトウェア株式会社: 'ワークフローシステム「GINGA Flow」',
  株式会社楓クラウド: 'クラウド型経費精算サービス「楓経費」',
  常盤システム開発株式会社: '受発注システム「TOKIWA EDI」'
};

/** What a contract of this type is about with this partner (a partner can have several kinds of contract). */
const SVC_WORK: Record<string, string> = {
  雪見倉庫株式会社: '入出庫作業業務',
  株式会社流星モビリティ: '配送車両の保守点検業務',
  株式会社楓クラウド: 'クラウドサービスの導入支援業務',
  銀河ソフトウェア株式会社: '業務アプリケーションの導入・保守業務',
  常盤システム開発株式会社: '受発注システムの開発業務',
  北斗システム株式会社: '基幹システムの保守運用業務',
  株式会社瑠璃ラボ: '新商品の試作評価業務',
  株式会社蒼天エナジー: 'エネルギー管理の支援業務'
};
function workFor(type: TypeCode, p: SeedPartner): SeedPartner {
  if (type === 'SVC' && SVC_WORK[p.name]) return { ...p, work: SVC_WORK[p.name] };
  if (type === 'SALES' && !p.work.endsWith('の売買')) return { ...p, work: '製品の売買' };
  return p;
}

function titleFor(type: TypeCode, p0: SeedPartner): string {
  const p = workFor(type, p0);
  const short = p.name.replace(/株式会社|合同会社|有限会社/g, '');
  switch (type) {
    case 'NDA':
      return `秘密保持契約書（${short}）`;
    case 'SALES':
      return p.work === '製品の売買' ? `売買基本契約書（${short}）` : `${p.work.replace(/の売買$/, '')}売買基本契約書（${short}）`;
    case 'LICENSE':
      return `${(PRODUCTS[p.name] ?? 'ソフトウェア').replace(/「.*」/, '')}使用許諾契約書（${short}）`;
    case 'LEASE':
      return `${p.work.replace(/の賃貸借$/, '')}賃貸借契約書（${short}）`;
    default:
      return `${p.work.replace(/業務$|の委託$/, '').replace(/の$/, '')}業務委託契約書（${short}）`;
  }
}

function amountFor(type: TypeCode, months: number): number | null {
  const r = (a: number, b: number) => Math.round(int(a, b) / 10) * 10_000 * 10;
  switch (type) {
    case 'NDA':
      return null;
    case 'SALES':
      return chance(0.35) ? null : r(300, 6000);
    case 'LICENSE':
      return r(30, 1200);
    case 'LEASE':
      return Math.round((int(8, 120) * months) / 1) * 10_000;
    default:
      return Math.round((int(15, 160) * months) / 1) * 10_000;
  }
}

function planContracts(): ContractPlan[] {
  const out: ContractPlan[] = [];
  for (const p of PARTNERS) {
    const since = int(2016, 2025);
    const staff = usersOf(p.dept);
    const owner = () => pick(staff.filter((u) => u.role !== 'manager').length ? staff.filter((u) => u.role !== 'manager') : staff).key;
    const own = owner();
    const kinds = p.types.filter((t) => t !== 'NDA');
    if (p.types.includes('NDA')) out.push(mk(p, 'NDA', `${since}-${String(int(1, 12)).padStart(2, '0')}-01`, 24, true, 12, 30, own));
    for (const type of kinds.slice(0, chance(0.5) ? 2 : 1)) {
      let start: Day = `${Math.max(since, int(since, 2025))}-${String(pick([1, 4, 4, 7, 10])).padStart(2, '0')}-01`;
      if (start > T) start = `${T.slice(0, 4)}-01-01`;
      const term = pick([12, 12, 24, 36]);
      const auto = chance(type === 'SALES' || type === 'LICENSE' ? 0.7 : 0.55);
      const notice = auto ? pick([30, 60, 90, 90]) : chance(0.4) ? 30 : null;
      let c = mk(p, type, start, term, auto, auto ? pick([12, 12, 24]) : null, notice, own);
      out.push(c);
      // fixed-term contracts that ended were usually signed again for a new term
      while (c.status === '満了' && chance(0.75)) {
        const next: Day = addDays(c.end!, 1);
        if (next > T) break;
        c = mk(p, type, next, pick([12, 24]), chance(0.4), 12, chance(0.5) ? 60 : 30, c.owner);
        out.push(c);
      }
    }
  }
  return out;
}

function mk(p: SeedPartner, type: TypeCode, start: Day, term: number, autoRenew: boolean, renewalMonths: number | null, noticeDays: number | null, owner: string): ContractPlan {
  let end: Day | null = addDays(addMonths(start, term), -1);
  const renewals: Day[] = [];
  let status: ContractStatus = '有効';
  if (autoRenew && renewalMonths) {
    while (end < T) {
      renewals.push(addDays(end, 1));
      end = addMonths(addDays(end, 1), renewalMonths);
      end = addDays(end, -1);
    }
  } else if (end < T) status = '満了';
  const months = term;
  return {
    partner: p,
    type,
    dept: p.dept,
    owner,
    title: titleFor(type, p),
    start,
    end,
    amount: amountFor(type, months),
    autoRenew,
    renewalMonths: autoRenew ? renewalMonths : null,
    noticeDays: autoRenew && !noticeDays ? 30 : noticeDays,
    status,
    signedOn: work(addDays(start, -int(3, 20))),
    renewals,
    format: chance(0.62) ? 'docx' : 'pdf',
    product: PRODUCTS[p.name]
  };
}

/** A few contracts get dates that make today's run send an alert, so the demo shows it. */
function pinDueToday(list: ContractPlan[]) {
  const take = (f: (c: ContractPlan) => boolean) => {
    const c = list.find((x) => f(x) && x.status === '有効' && !x.pending && !(x as { pinned?: boolean }).pinned);
    if (c) (c as { pinned?: boolean }).pinned = true;
    return c;
  };
  const set = (c: ContractPlan | undefined, end: Day, auto: boolean, notice: number | null, renew: number | null, owner?: string) => {
    if (!c) return;
    c.end = end;
    c.autoRenew = auto;
    c.noticeDays = notice;
    c.renewalMonths = auto ? renew : null;
    if (owner) c.owner = owner;
    const term = auto ? renew! : 12;
    c.start = addDays(addMonths(addDays(end, 1), -term), 0);
    c.renewals = [];
    if (auto) {
      // it has already renewed since it was first signed
      let s0 = c.start;
      for (let i = 0; i < int(1, 3); i++) {
        c.renewals.unshift(s0);
        s0 = addMonths(s0, -term);
      }
      c.start = s0;
    }
    c.signedOn = work(addDays(c.start, -int(5, 15)));
  };
  set(take((c) => c.dept === 'SALES' && c.type === 'SVC'), addDays(T, 30 + 90), true, 90, 12, 'ogawa');
  set(take((c) => c.dept === 'SALES' && c.type === 'SALES'), addDays(T, 60), false, null, null, 'ogawa');
  set(take((c) => c.dept === 'PROC' && c.type === 'SALES'), addDays(T, 7), false, 30, null, 'nakajima');
  set(take((c) => c.dept === 'SALES' && c.type !== 'NDA'), addDays(T, 14 + 60), true, 60, 12, 'murakami');
  set(take((c) => c.dept === 'LOGI' && c.type === 'SVC'), addDays(T, 30), false, null, null, 'shimizu');
}

function pinPending(list: ContractPlan[]) {
  // recent drafts and requests in progress
  const fresh = (dept: DeptCode, type: TypeCode, owner: string, pending: 'draft' | 'approval', amount: number | null) => {
    const p = PARTNERS.find((x) => x.dept === dept && x.types.includes(type) && !list.some((c) => c.partner === x && c.type === type && c.pending))!;
    const start = addMonths(`${T.slice(0, 7)}-01`, 1);
    const c: ContractPlan = {
      partner: p,
      type,
      dept,
      owner,
      title: titleFor(type, p),
      start,
      end: addDays(addMonths(start, 12), -1),
      amount,
      autoRenew: type !== 'NDA',
      renewalMonths: type !== 'NDA' ? 12 : null,
      noticeDays: type !== 'NDA' ? 60 : null,
      status: pending === 'draft' ? '下書き' : '承認待ち',
      signedOn: start,
      renewals: [],
      format: 'docx',
      pending
    };
    list.push(c);
  };
  fresh('SALES', 'SALES', 'sasaki', 'approval', 24_000_000);
  fresh('SALES', 'NDA', 'okamoto', 'approval', null);
  fresh('PROC', 'SALES', 'kondo', 'approval', 6_000_000);
  fresh('IT', 'SVC', 'saito', 'approval', 14_400_000);
  fresh('LOGI', 'SVC', 'shimizu', 'draft', 3_600_000);
  fresh('GA', 'SVC', 'inoue', 'draft', 1_800_000);
}

function pinOld(list: ContractPlan[]) {
  // contracts that ended long ago: their retention period is over (one is under legal hold)
  const old = (p: SeedPartner, type: TypeCode, start: Day, hold = false) => {
    const end = addDays(addMonths(start, 24), -1);
    list.push({ partner: p, type, dept: p.dept, owner: usersOf(p.dept)[0].key, title: titleFor(type, p), start, end, amount: amountFor(type, 24), autoRenew: false, renewalMonths: null, noticeDays: null, status: '満了', signedOn: work(addDays(start, -10)), renewals: [], format: 'pdf', hold });
  };
  old(PARTNERS.find((p) => p.name === '湊川運輸株式会社')!, 'SVC', '2013-04-01', true);
  old(PARTNERS.find((p) => p.name === '白樺商会株式会社')!, 'SALES', '2012-10-01');
  old(PARTNERS.find((p) => p.name === '株式会社みなと設備')!, 'SVC', '2014-04-01');
  old(PARTNERS.find((p) => p.name === '霧島工業株式会社')!, 'SALES', '2013-07-01');
}

function pinTerminated(list: ContractPlan[]) {
  let n = 0;
  for (const c of list) {
    if (n >= 4) break;
    if (c.status === '有効' && c.type === 'SVC' && !c.pending && !(c as { pinned?: boolean }).pinned && c.start < addMonths(T, -18) && chance(0.4)) {
      c.status = '解約';
      c.terminatedOn = addDays(`${addMonths(T, -int(2, 10)).slice(0, 7)}-01`, -1);
      c.end = c.terminatedOn;
      c.renewals = c.renewals.filter((r) => r <= c.terminatedOn!);
      n++;
    }
  }
}

async function seedContracts(c: Ctx) {
  const list = planContracts();
  pinDueToday(list);
  pinTerminated(list);
  pinPending(list);
  pinOld(list);
  list.sort((a, b) => a.signedOn.localeCompare(b.signedOn));
  const seq: Record<string, number> = {};
  const created: { id: number; plan: ContractPlan; number: string; docId: number }[] = [];

  for (const k of list) {
    const year = k.start.slice(0, 4);
    seq[year] = (seq[year] ?? 0) + 1;
    const number = `CT-${year}-${String(seq[year]).padStart(4, '0')}`;
    const draftStart = work(addDays(k.signedOn, -int(25, 40)));
    const createdAt = k.pending ? busy(addDays(T, -int(2, 9))) : busy(draftStart);
    const r = await db
      .insertInto('contracts')
      .values({
        number,
        title: k.title,
        partner_id: c.partnerId[k.partner.name],
        department_id: c.deptId[k.dept],
        owner_id: c.userId[k.owner],
        type_id: c.typeId[k.type],
        start_date: k.start,
        end_date: k.end,
        amount: k.amount,
        auto_renew: k.autoRenew,
        renewal_months: k.renewalMonths,
        notice_days: k.noticeDays,
        status: k.status,
        signed_on: k.pending ? null : k.signedOn,
        notes: k.hold ? '2016年に委託料の精算で係争。訴訟記録と合わせて保管する。' : '',
        created_by: c.userId[k.owner],
        created_at: createdAt,
        updated_at: createdAt
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    ev({ at: createdAt, actorId: c.userId[k.owner], action: '契約登録', objectType: 'contract', objectId: r.id, objectLabel: `${number} ${k.title}`, detail: { partner: k.partner.name, amount: k.amount, startDate: k.start, endDate: k.end, autoRenew: k.autoRenew } });

    const terms: Terms = { start: k.start, end: k.renewals.length ? addDays(k.renewals[0], -1) : k.end, amount: k.amount, autoRenew: k.autoRenew, renewalMonths: k.renewalMonths, noticeDays: k.noticeDays, signedOn: k.signedOn };
    const pool = EDITS_BY_TYPE[k.type] ?? EDITS_BY_TYPE.SVC;
    const edits = [...pool].sort(() => rnd() - 0.5);
    const cfgEdits = new Set<Edit>(edits.slice(0, int(2, Math.min(4, edits.length))));
    const isContract = true;
    const conf: Confidentiality = k.amount && k.amount >= 30_000_000 && chance(0.4) ? '機密' : '社内';
    const versions: VersionPlan[] = [];
    const approvals: ApprovalPlan[] = [];
    const short = k.partner.name.replace(/株式会社|合同会社|有限会社/g, '');
    const fname = (v: string, ext: string) => `${k.title.replace(/（.*）/, '')}_${short}_${v}.${ext}`;
    let status: DocStatus = '承認済';

    if (k.format === 'docx') {
      // drafts: each one adds the next agreed change
      const applied = new Set<Edit>();
      const order = [...cfgEdits];
      const nDrafts = Math.min(order.length + 1, k.pending === 'draft' ? int(1, 2) : int(2, 4));
      let t0 = k.pending ? createdAt : busy(draftStart);
      const rejectAt = !k.pending && nDrafts >= 3 && chance(0.18) ? nDrafts - 2 : -1;
      for (let i = 0; i < nDrafts; i++) {
        const edit = i > 0 ? order[i - 1] : null;
        if (edit) applied.add(edit);
        const doc = contractDoc(k.type, k.title.replace(/（.*）/, ''), workFor(k.type, k.partner), terms, new Set(applied), k.product);
        const by = i === 0 ? k.owner : chance(0.25) ? 'maeda' : k.owner;
        versions.push({ doc, format: 'docx', fileName: fname(`v0${i + 1}`, 'docx'), comment: i === 0 ? '初版ドラフト' : `${pick(['先方コメント反映', '法務コメント反映', '社内確認後の修正'])}（${EDIT_LABEL[edit!]}）`, by, at: t0, no: { major: 0, minor: i + 1 } });
        if (i === rejectAt) {
          const req = new Date(t0.getTime() + int(1, 3) * 3600_000);
          const ap = approvalHistory(c, i, k.owner, req, new Date(req.getTime() + 2 * 86400_000), isContract, conf === '機密', k.amount);
          const li = ap.steps.findIndex((st) => st.name.includes('法務'));
          const ri = li >= 0 ? li : 0;
          ap.steps = ap.steps.map((st, j) => (j < ri ? st : j === ri ? { ...st, status: '却下', comment: `${EDIT_LABEL[order[i]]}をお願いします。`, at: new Date(req.getTime() + 86400_000) } : { ...st, status: 'スキップ', comment: '', at: null }));
          ap.status = '却下';
          ap.decidedAt = new Date(req.getTime() + 86400_000);
          approvals.push(ap);
          t0 = busy(addDays(work(addDays(draftStart, (i + 1) * int(4, 7))), 1));
        } else t0 = busy(work(addDays(draftStart, (i + 1) * int(4, 7))));
        if (t0.getTime() > Date.parse(`${k.signedOn}T18:00:00+09:00`) && !k.pending) t0 = at(work(addDays(k.signedOn, -2)), 15);
      }
      // the last draft is the signed text
      const last = versions.length - 1;
      if (k.pending === 'approval') {
        const req = busy(addDays(T, -int(0, 3)));
        const r2 = route(c, k.owner, isContract, conf === '機密', k.amount);
        const done = int(0, Math.max(0, r2.length - 1));
        approvals.push({
          draft: last,
          requester: k.owner,
          requestedAt: req,
          steps: r2.map((st, i) => ({ name: st.name, approver: st.approver, reason: st.reason, status: i < done ? '承認' : i === done ? '承認待ち' : '待機', comment: i < done ? pick(OK_COMMENTS) : '', at: i < done ? new Date(req.getTime() + (i + 1) * 3 * 3600_000) : null })),
          status: '進行中',
          decidedAt: null,
          note: '来月開始のため、今月中の締結をお願いします。'
        });
        status = '承認待ち';
      } else if (k.pending === 'draft') status = '下書き';
      else {
        const req = new Date(versions[last].at.getTime() + int(1, 4) * 3600_000);
        const done = new Date(Math.max(req.getTime() + 3 * 3600_000, at(work(addDays(k.signedOn, -1)), 16).getTime()));
        approvals.push(approvalHistory(c, last, k.owner, req, done, isContract, conf === '機密', k.amount));
        versions.push({ ...versions[last], comment: `承認により発行（版 0.${last + 1} を承認）`, by: approvals[approvals.length - 1].steps.at(-1)!.approver, at: done, no: { major: 1, minor: 0 }, reuse: true });
      }
    } else {
      // signed paper contract, scanned: registered as 0.1 and approved for the register
      const doc = contractDoc(k.type, k.title.replace(/（.*）/, ''), workFor(k.type, k.partner), terms, cfgEdits, k.product);
      const reg = busy(addDays(k.signedOn, int(1, 5)));
      versions.push({ doc, format: 'pdf', fileName: fname('締結版', 'pdf'), comment: '締結版（押印済み）を登録', by: k.owner, at: reg, no: { major: 0, minor: 1 } });
      const req = new Date(reg.getTime() + int(1, 3) * 3600_000);
      const done = new Date(req.getTime() + int(1, 3) * 86400_000);
      approvals.push(approvalHistory(c, 0, k.owner, req, done, isContract, conf === '機密', k.amount));
      versions.push({ ...versions[0], comment: '承認により発行（版 0.1 を承認）', by: approvals[0].steps.at(-1)!.approver, at: done, no: { major: 1, minor: 0 }, reuse: true });
    }

    const tags = [k.type === 'SALES' ? '基本契約' : null, k.autoRenew ? '自動更新' : null, k.type === 'SVC' ? '個人情報' : null, k.hold ? '係争' : null].filter(Boolean) as string[];
    const docId = await insertDoc(c, {
      lib: k.dept,
      type: k.type,
      title: k.title,
      description: `${workFor(k.type, k.partner).work}に関する契約（${number}）`,
      dept: k.dept,
      partner: k.partner,
      contractId: r.id,
      contractNumber: number,
      contractTerms: { start: k.start, end: k.end, amount: k.amount, status: k.status },
      conf,
      tags,
      createdBy: k.owner,
      versions,
      approvals,
      status,
      unique: conf === '機密' ? [{ principal: `user:${c.userId[k.owner]}`, level: 'manage' }, { principal: 'role:legal', level: 'edit' }, { principal: `user:${c.userId[USERS.find((u) => u.key === k.owner)!.manager ?? 'takagi']}`, level: 'read' }] : undefined,
      legalHold: k.hold ? { by: 'matsui', at: busy('2016-09-12'), reason: '委託料の精算をめぐる係争（訴訟記録と合わせて保存）' } : undefined,
      checkedOut: k.pending === 'draft' && k.owner === 'shimizu' ? { by: 'shimizu', at: busy(addDays(T, -1)) } : undefined
    });
    created.push({ id: r.id, plan: k, number, docId });

    // renewals and endings recorded by the daily flow
    for (const day of k.renewals)
      ev({ at: at(day, 8, 0), actorId: null, action: '自動更新', objectType: 'contract', objectId: r.id, objectLabel: `${number} ${k.title}`, detail: { newEndDate: addDays(addMonths(day, k.renewalMonths!), -1), renewals: 1 } });
    if (k.status === '満了' && k.end) ev({ at: at(addDays(k.end, 1), 8, 0), actorId: null, action: '満了', objectType: 'contract', objectId: r.id, objectLabel: `${number} ${k.title}`, detail: { endDate: k.end } });
    if (k.status === '解約') ev({ at: busy(addDays(k.terminatedOn!, -int(20, 40))), actorId: c.userId[k.owner], action: '解約', objectType: 'contract', objectId: r.id, objectLabel: `${number} ${k.title}`, detail: { on: k.terminatedOn, reason: pick(['業務の内製化のため', '拠点統合により不要となったため', '委託先の見直しのため']) } });
  }
  return created;
}

// ------------------------------------------------------------------ attachments and other documents
async function seedAttachments(c: Ctx, contracts: Awaited<ReturnType<typeof seedContracts>>) {
  let po = 0;
  for (const { id, plan: k, number } of contracts) {
    if (k.pending || k.status === '満了' && k.start < '2015-01-01') continue;
    const short = k.partner.name.replace(/株式会社|合同会社|有限会社/g, '');
    // 作業範囲記述書 for service contracts
    if (k.type === 'SVC' && chance(0.35)) {
      const d = sowDoc(workFor('SVC', k.partner), number, k.start, k.end);
      const t0 = busy(addDays(k.signedOn, int(1, 10)));
      await insertDoc(c, {
        lib: k.dept, type: 'SOW', title: `作業範囲記述書（${short}・${number}）`, description: `${workFor('SVC', k.partner).work}の作業範囲`, dept: k.dept, partner: k.partner, contractId: id, contractNumber: number,
        conf: '社内', tags: [], createdBy: k.owner, versions: [{ doc: d, format: 'docx', fileName: `作業範囲記述書_${short}.docx`, comment: '初版', by: k.owner, at: t0, no: { major: 1, minor: 0 } }], approvals: [], status: '承認済'
      });
    }
    // 覚書 when the fee changed
    if (k.type === 'SVC' && k.amount && k.status === '有効' && k.start < addMonths(T, -14) && chance(0.3)) {
      const from = `${addMonths(T, -int(2, 12)).slice(0, 7)}-01`;
      const newAmount = Math.round((k.amount * pick([1.05, 1.08, 1.1, 0.95])) / 10000) * 10000;
      const d = memoDoc(k.partner, k.title.replace(/（.*）/, ''), k.signedOn, from, newAmount, work(addDays(from, -10)));
      const reg = busy(addDays(from, -int(5, 9)));
      const ap = approvalHistory(c, 0, k.owner, new Date(reg.getTime() + 3600_000), new Date(reg.getTime() + 2 * 86400_000), true, false, newAmount, '委託料改定の覚書です。');
      await insertDoc(c, {
        lib: k.dept, type: 'MEMO', title: `覚書（委託料改定・${short}）`, description: `${number} の委託料を ${yenText(newAmount)} に変更`, dept: k.dept, partner: k.partner, contractId: id, contractNumber: number,
        contractTerms: { start: k.start, end: k.end, amount: k.amount, status: k.status }, conf: '社内', tags: ['委託料改定'], createdBy: k.owner,
        versions: [
          { doc: d, format: 'pdf', fileName: `覚書_委託料改定_${short}.pdf`, comment: '締結版を登録', by: k.owner, at: reg, no: { major: 0, minor: 1 } },
          { doc: d, format: 'pdf', fileName: `覚書_委託料改定_${short}.pdf`, comment: '承認により発行（版 0.1 を承認）', by: ap.steps.at(-1)!.approver, at: ap.decidedAt!, no: { major: 1, minor: 0 }, reuse: true }
        ],
        approvals: [ap], status: '承認済'
      });
    }
    // 注文書 under purchasing master agreements
    if (k.dept === 'PROC' && k.type === 'SALES' && k.status === '有効') {
      for (let i = 0; i < int(1, 3); i++) {
        po++;
        const date = work(addDays(T, -int(5, 300)));
        const no = `PO-${date.slice(0, 4)}-${String(po).padStart(4, '0')}`;
        const lines = Array.from({ length: int(1, 4) }, () => ({ item: pick(['部品A-120', 'ブラケットB-7', 'ハウジングC-33', '樹脂ペレットPP-2', '基板コネクタK-9', '作業衣（夏用）']), qty: int(10, 500), price: int(3, 900) * 10 }));
        const d = poDoc(k.partner, no, date, lines);
        await insertDoc(c, {
          lib: 'PROC', type: 'PO', title: `注文書 ${no}（${short}）`, description: `${number} に基づく個別注文`, dept: 'PROC', partner: k.partner, contractId: id, contractNumber: number,
          conf: '社内', tags: ['注文'], createdBy: pick(['nakajima', 'kondo']), versions: [{ doc: d, format: 'pdf', fileName: `${no}.pdf`, comment: '発行', by: pick(['nakajima', 'kondo']), at: busy(date), no: { major: 1, minor: 0 } }], approvals: [], status: '承認済'
        });
      }
    }
  }
}

async function seedPolicies(c: Ctx) {
  for (const [name, purpose] of POLICIES) {
    const revs = int(1, 3);
    const versions: VersionPlan[] = [];
    const approvals: ApprovalPlan[] = [];
    let day: Day = `${int(2016, 2019)}-04-01`;
    for (let r = 1; r <= revs; r++) {
      const d = policyDoc(name, purpose, r, day);
      const by = name.includes('契約') || name.includes('反社') ? 'morimoto' : 'inoue';
      const draftAt = busy(addDays(day, -30));
      versions.push({ doc: d, format: 'pdf', fileName: `${name}.pdf`, comment: r === 1 ? '制定案' : `改定案（第${r}版）`, by, at: draftAt, no: { major: r - 1, minor: 1 } });
      const ap = approvalHistory(c, versions.length - 1, by, new Date(draftAt.getTime() + 86400_000), busy(addDays(day, -7)), false, false, null, r === 1 ? '新規制定' : '改定');
      approvals.push(ap);
      versions.push({ doc: d, format: 'pdf', fileName: `${name}.pdf`, comment: `承認により発行（${r === 1 ? '制定' : '改定'}）`, by: ap.steps.at(-1)!.approver, at: ap.decidedAt!, no: { major: r, minor: 0 }, reuse: true });
      day = `${Number(day.slice(0, 4)) + int(2, 3)}-04-01`;
      if (day > T) break;
    }
    await insertDoc(c, { lib: 'POLICY', type: 'POLICY', title: name, description: purpose, dept: name.includes('契約') || name.includes('反社') ? 'LEGAL' : 'GA', partner: null, contractId: null, contractNumber: null, conf: '公開', tags: ['規程'], createdBy: versions[0].by, versions, approvals, status: '承認済' });
  }
}

const TOPICS: Record<string, string[]> = {
  SALES: ['{p}との取引条件の見直しについて', '{p}向け提案の進捗', '売買基本契約の更新方針（{p}）', '新規取引先の与信確認', '販促物の制作スケジュール'],
  PROC: ['{p}からの値上げ要請への対応', '仕入先の品質監査の結果（{p}）', '注文書の電子化の進め方', '{p}との基本契約の検収条件', '代替仕入先の選定'],
  LOGI: ['{p}の配送遅延の状況', '倉庫の賃貸借契約の更新（{p}）', '年末繁忙期の輸送体制', '{p}への委託範囲の追加', '在庫点検の自動化'],
  IT: ['{p}の保守契約の更新について', 'ライセンス数の見直し（{p}）', '障害対応の振り返り', 'クラウド移行の計画', '{p}とのセキュリティ確認書の取り交わし'],
  GA: ['事務所の賃貸借契約（{p}）の更新', '清掃・警備の委託先の評価（{p}）', '防災訓練の実施', '複合機の入替え（{p}）', '文書の保存期間の見直し']
};
const DECISIONS = ['自動更新を前提に、委託料は据え置きで交渉する', '更新拒絶の期限までに方針を決める（担当：{o}）', '法務部に契約審査を依頼する', '損害賠償の上限について先方と再協議する', '次回までに比較見積りを取得する', '現行条件で契約を継続する'];

async function seedMinutes(c: Ctx) {
  for (const dept of ['SALES', 'PROC', 'LOGI', 'IT', 'GA'] as DeptCode[]) {
    const staff = usersOf(dept);
    const partners = PARTNERS.filter((p) => p.dept === dept);
    for (let m = 17; m >= 0; m--) {
      const day = work(addDays(`${addMonths(T, -m).slice(0, 7)}-01`, int(7, 12)));
      if (day > T) continue;
      const topics = [...TOPICS[dept]].sort(() => rnd() - 0.5).slice(0, 3).map((t) => t.replace('{p}', pick(partners).name));
      const owner = pick(staff);
      const decisions = [...DECISIONS].sort(() => rnd() - 0.5).slice(0, 2).map((d) => d.replace('{o}', owner.name));
      const d = minutesDoc(c.deptName[dept], day, staff.map((u) => u.name), topics, decisions);
      const rec = staff[staff.length - 1].key;
      await insertDoc(c, {
        lib: dept, type: 'MINUTES', title: `${c.deptName[dept]} 定例会議 議事録（${day.slice(0, 4)}年${Number(day.slice(5, 7))}月）`, description: topics.join('／'), dept, partner: null, contractId: null, contractNumber: null, conf: '社内', tags: ['定例会議'], createdBy: rec,
        versions: [{ doc: d, format: 'docx', fileName: `定例会議議事録_${day}.docx`, comment: '作成', by: rec, at: at(day, 15), no: { major: 1, minor: 0 } }], approvals: [], status: '承認済'
      });
    }
  }
}

async function seedReports(c: Ctx, contracts: Awaited<ReturnType<typeof seedContracts>>) {
  for (const dept of ['SALES', 'PROC', 'LOGI'] as DeptCode[]) {
    for (let y = 2019; y <= Number(T.slice(0, 4)); y++)
      for (const half of [1, 2]) {
        const day = work(`${y}-${half === 1 ? '07' : '12'}-${half === 1 ? '10' : '20'}`);
        if (day > T) continue;
        const mine = contracts.filter((x) => x.plan.dept === dept && x.plan.start <= day);
        const d = reportDoc(`${c.deptName[dept]} 取引状況報告（${y}年${half === 1 ? '上期' : '下期'}）`, c.deptName[dept], day, [
          '## 1. 概況',
          `有効な契約 ${mine.filter((x) => !x.plan.end || x.plan.end >= day).length} 件、期中の新規契約 ${mine.filter((x) => x.plan.start.slice(0, 4) === String(y)).length} 件。`,
          '## 2. 主な取引先',
          ...[...new Set(mine.map((x) => x.plan.partner.name))].slice(0, 5).map((n) => `・${n}`),
          '## 3. 課題',
          pick(['原材料価格の上昇による値上げ要請が続いている。', '契約更新の判断が期限直前になる案件があった。', '検収の遅れが支払の遅延につながった事例があった。'])
        ]);
        const by = usersOf(dept)[0].key;
        await insertDoc(c, {
          lib: dept, type: 'REPORT', title: `${c.deptName[dept]} 取引状況報告（${y}年${half === 1 ? '上期' : '下期'}）`, description: '半期ごとの取引状況', dept, partner: null, contractId: null, contractNumber: null, conf: '社内', tags: ['報告'], createdBy: by,
          versions: [{ doc: d, format: 'pdf', fileName: `取引状況報告_${y}_${half}.pdf`, comment: '提出', by, at: at(day, 16), no: { major: 1, minor: 0 } }], approvals: [], status: '承認済'
        });
      }
  }
  // legal: monthly review report
  for (let m = 11; m >= 0; m--) {
    const day = work(addDays(`${addMonths(T, -m).slice(0, 7)}-01`, 3));
    if (day > T) continue;
    const ym = day.slice(0, 7);
    const reviewed = contracts.filter((x) => x.plan.signedOn.slice(0, 7) === addMonths(`${ym}-01`, -1).slice(0, 7));
    const d = reportDoc(`契約審査月報（${Number(day.slice(5, 7))}月）`, '法務部', day, [
      '## 審査件数',
      `前月の審査 ${reviewed.length + int(2, 6)} 件（うち差戻し ${int(0, 2)} 件）。`,
      '## 主な指摘',
      ...['損害賠償の上限の設定漏れ', '自動更新条項の更新拒絶期限の確認', '再委託の承諾手続', '反社会的勢力の排除条項の欠落'].sort(() => rnd() - 0.5).slice(0, 2).map((x) => `・${x}`)
    ]);
    await insertDoc(c, {
      lib: 'LEGAL', type: 'REPORT', title: `契約審査月報（${day.slice(0, 4)}年${Number(day.slice(5, 7))}月）`, description: '法務部の契約審査の記録', dept: 'LEGAL', partner: null, contractId: null, contractNumber: null, conf: '社内', tags: ['契約審査'], createdBy: 'maeda',
      versions: [{ doc: d, format: 'pdf', fileName: `契約審査月報_${ym}.pdf`, comment: '作成', by: 'maeda', at: at(day, 17), no: { major: 1, minor: 0 } }], approvals: [], status: '承認済'
    });
  }
  // internal audit
  for (const [q, day] of [['2026年度 第1四半期', '2026-07-15'], ['2026年度 第2四半期', '2026-10-15']] as const) {
    if (day > T) continue;
    const d = reportDoc(`内部監査報告書（${q}）`, '内部監査室', day, ['## 監査対象', '契約管理プロセス（契約登録・承認・期限管理）', '## 結果', '承認ルートと監査ログの整合を確認した。重大な指摘事項はない。', '## 改善提案', '更新拒絶の期限が近い契約は、担当者に加えて上長にも通知すること。']);
    await insertDoc(c, {
      lib: 'AUDIT', type: 'REPORT', title: `内部監査報告書（${q}）`, description: '契約管理プロセスの監査', dept: 'AUDIT', partner: null, contractId: null, contractNumber: null, conf: '社内', tags: ['内部監査'], createdBy: 'fujii',
      versions: [{ doc: d, format: 'pdf', fileName: `内部監査報告書_${day}.pdf`, comment: '提出', by: 'fujii', at: at(day, 15), no: { major: 1, minor: 0 } }], approvals: [], status: '承認済'
    });
  }
}

async function seedConfidential(c: Ctx) {
  const boardGrants = [
    { principal: `user:${c.userId.takagi}`, level: 'manage' as const },
    { principal: `user:${c.userId.yoshida}`, level: 'edit' as const },
    { principal: 'role:legal', level: 'read' as const }
  ];
  for (let m = 15; m >= 0; m--) {
    const day = work(addDays(`${addMonths(T, -m).slice(0, 7)}-01`, 19));
    if (day > T) continue;
    const ym = `${day.slice(0, 4)}年${Number(day.slice(5, 7))}月`;
    const items = [...['中期経営計画の進捗', '資本業務提携の検討（株式会社瑠璃ラボ）', '大型契約の締結（契約金額1億円以上）', '内部監査の結果報告', '政策保有株式の見直し', '物流拠点の統合']].sort(() => rnd() - 0.5).slice(0, 3);
    const d = reportDoc(`取締役会議事録（${ym}）`, '経営企画部', day, ['## 出席者', '取締役 5名、監査役 2名', '## 議案', ...items.map((x, i) => `第${i + 1}号議案 ${x}`), '## 決議', '各議案は、出席取締役全員の賛成により原案どおり承認された。']);
    await insertDoc(c, {
      lib: 'BOARD', type: 'MINUTES', title: `取締役会議事録（${ym}）`, description: items.join('／'), dept: 'KIKAKU', partner: null, contractId: null, contractNumber: null, conf: '機密', tags: ['取締役会'], createdBy: 'yoshida',
      versions: [{ doc: d, format: 'pdf', fileName: `取締役会議事録_${day}.pdf`, comment: '確定版', by: 'yoshida', at: at(addDays(day, 3), 11), no: { major: 1, minor: 0 } }], approvals: [], status: '承認済', unique: boardGrants
    });
  }
  const ruri = PARTNERS.find((p) => p.name === '株式会社瑠璃ラボ')!;
  const d1 = reportDoc('資本業務提携の検討資料（株式会社瑠璃ラボ）', '経営企画部', addDays(T, -40), ['## 目的', '新商品の共同開発を加速するため、株式会社瑠璃ラボとの資本業務提携を検討する。', '## 論点', '出資比率、取締役の派遣、知的財産の帰属、秘密保持契約の範囲', '## 今後の進め方', '秘密保持契約の締結後、デューデリジェンスを実施する。']);
  await insertDoc(c, {
    lib: 'KIKAKU', type: 'REPORT', title: '資本業務提携の検討資料（株式会社瑠璃ラボ）', description: '取締役会付議前の検討資料', dept: 'KIKAKU', partner: ruri, contractId: null, contractNumber: null, conf: '機密', tags: ['M&A', '取締役会'], createdBy: 'yoshida',
    versions: [{ doc: d1, format: 'pdf', fileName: '資本業務提携_検討資料.pdf', comment: '初版', by: 'yoshida', at: busy(addDays(T, -40)), no: { major: 1, minor: 0 } }], approvals: [], status: '承認済',
    unique: [{ principal: `user:${c.userId.takagi}`, level: 'manage' }, { principal: `user:${c.userId.yoshida}`, level: 'edit' }, { principal: 'role:legal', level: 'read' }]
  });
  const d2 = reportDoc('価格改定方針（2027年度）', '営業部', addDays(T, -20), ['## 方針', '主要取引先への販売価格を2027年4月から平均3%改定する。', '## 対象', '売買基本契約に基づく継続取引のうち、取引予定総額が1,000万円以上のもの', '## 交渉の進め方', '個別契約の更新時期に合わせて順次交渉する。']);
  await insertDoc(c, {
    lib: 'SALES', type: 'REPORT', title: '価格改定方針（2027年度）', description: '営業部長・役員限り', dept: 'SALES', partner: null, contractId: null, contractNumber: null, conf: '機密', tags: ['価格'], createdBy: 'ishida',
    versions: [{ doc: d2, format: 'docx', fileName: '価格改定方針_2027.docx', comment: '初版', by: 'ishida', at: busy(addDays(T, -20)), no: { major: 1, minor: 0 } }], approvals: [], status: '承認済',
    unique: [{ principal: `user:${c.userId.ishida}`, level: 'manage' }, { principal: `user:${c.userId.takagi}`, level: 'read' }]
  });
}

// ------------------------------------------------------------------ alerts, flows, activity
async function seedAlertsAndFlows(c: Ctx, contracts: Awaited<ReturnType<typeof seedContracts>>) {
  const sentRows: { contract_id: number; kind: 'end' | 'notice'; threshold: number; target_date: Day; sent_at: Date }[] = [];
  const perDay = new Map<Day, number>();
  for (const { id, plan: k } of contracts) {
    if (k.status !== '有効' || !k.end) continue;
    const terms = { startDate: k.start, endDate: k.end, autoRenew: k.autoRenew, renewalMonths: k.renewalMonths, noticeDays: k.noticeDays, status: k.status };
    // replay the daily runs of the last 120 days
    const sent = new Set<string>();
    for (let back = 120; back >= 1; back--) {
      const day = addDays(T, -back);
      for (const a of dueAlerts(terms, day, { end: [90, 60, 30, 7], notice: [30, 14, 7] }, sent)) {
        sent.add(alertKey(a.kind, a.threshold, a.targetDate));
        sentRows.push({ contract_id: id, kind: a.kind, threshold: a.threshold, target_date: a.targetDate, sent_at: at(day, 8, 0) });
        perDay.set(day, (perDay.get(day) ?? 0) + 1);
        if (back <= 30) {
          await db.insertInto('notifications').values({ user_id: c.userId[k.owner], title: '契約の期限が近づいています（1件）', body: `${k.title}：${a.kind === 'notice' ? '更新拒絶の期限' : '契約満了'}まで${a.daysLeft}日（${a.targetDate}）`, link: `/contracts/${id}`, created_at: at(day, 8, 0), read_at: back > 2 ? at(day, 9) : null }).execute();
        }
      }
    }
  }
  for (let i = 0; i < sentRows.length; i += 500) await db.insertInto('alerts_sent').values(sentRows.slice(i, i + 500)).execute();

  // the daily runs of the last 30 days
  for (let back = 30; back >= 1; back--) {
    const day = addDays(T, -back);
    const n = perDay.get(day) ?? 0;
    const renewed = contracts.filter((x) => x.plan.renewals.includes(day)).length;
    const expired = contracts.filter((x) => x.plan.status === '満了' && x.plan.end && addDays(x.plan.end, 1) === day).length;
    const active = contracts.filter((x) => x.plan.status === '有効' && x.plan.start <= day).length;
    const started = at(day, 8, 0);
    const parts = [n ? `通知 ${n} 件（担当 ${Math.min(n, int(1, n))} 名・上長 ${n > 1 ? int(0, 1) : 0} 名）` : '通知対象なし'];
    if (renewed) parts.push(`自動更新 ${renewed} 件`);
    if (expired) parts.push(`満了 ${expired} 件`);
    const run = await db
      .insertInto('flow_runs')
      .values({ flow: '契約期限アラート', trigger: 'スケジュール', status: '成功', summary: parts.join('・'), started_at: started, finished_at: new Date(started.getTime() + int(300, 1800)) })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('flow_steps')
      .values([
        { run_id: run.id, seq: 1, name: '満了日を過ぎた契約の処理', status: '成功', detail: `対象 ${renewed + expired} 件：自動更新 ${renewed} 件・満了 ${expired} 件`, ms: int(8, 40) },
        { run_id: run.id, seq: 2, name: '期限が近い契約の抽出', status: '成功', detail: `有効な契約 ${active} 件中 ${n} 件が対象`, ms: int(10, 60) },
        { run_id: run.id, seq: 3, name: '担当者と上長への通知', status: n ? '成功' : 'スキップ', detail: n ? `担当者へ ${n} 件を通知` : '通知対象なし', ms: n ? int(80, 400) : 0 },
        { run_id: run.id, seq: 4, name: '送信記録', status: n ? '成功' : 'スキップ', detail: n ? `${n} 件を記録（同じ期限・しきい値では再送しません）` : '記録なし', ms: n ? int(3, 12) : 0 }
      ])
      .execute();
  }
  // weekly retention reviews
  for (let back = 56; back >= 1; back--) {
    const day = addDays(T, -back);
    if (weekday(day) !== 1) continue;
    const started = at(day, 8, 1);
    const run = await db.insertInto('flow_runs').values({ flow: '保存期間の見直し', trigger: 'スケジュール', status: '成功', summary: '期間満了の文書を法務担当へ通知', started_at: started, finished_at: new Date(started.getTime() + 900) }).returning('id').executeTakeFirstOrThrow();
    await db.insertInto('flow_steps').values([{ run_id: run.id, seq: 1, name: '保存期間の判定', status: '成功', detail: '期間満了・リーガルホールドを判定', ms: int(40, 120) }, { run_id: run.id, seq: 2, name: '法務担当への通知', status: '成功', detail: '法務担当 3 名へ通知', ms: int(80, 200) }]).execute();
  }
  // approval routing, as it ran for the requests of the last 60 days
  const cutoff = Date.parse(`${addDays(T, -60)}T00:00:00+09:00`);
  for (const f of flowEvents.filter((x) => x.at.getTime() >= cutoff).sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const name = (k: string) => USERS.find((u) => u.key === k)!.name;
    const run = await db
      .insertInto('flow_runs')
      .values({ flow: '承認ルートの決定', trigger: 'イベント', status: '成功', summary: `「${f.title}」${f.steps.map((s) => s.name).join(' → ')}`, started_by: c.userId[f.by], started_at: f.at, finished_at: new Date(f.at.getTime() + 300) })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('flow_steps')
      .values([
        { run_id: run.id, seq: 1, name: 'ルールの適用', status: '成功', detail: `${f.why} → ${f.steps.map((s) => s.name).join(' → ')}`, ms: int(2, 9) },
        { run_id: run.id, seq: 2, name: '申請の登録', status: '成功', detail: `${f.steps.length} 段階（${f.steps.map((s) => name(s.approver)).join(' → ')}）`, ms: int(5, 20) },
        { run_id: run.id, seq: 3, name: '承認者への通知', status: '成功', detail: `${name(f.steps[0].approver)} さんへ通知`, ms: int(30, 120) }
      ])
      .execute();
  }
  // notices waiting for the approvers of open requests
  const open = await db
    .selectFrom('approval_steps as s')
    .innerJoin('approvals as a', 'a.id', 's.approval_id')
    .innerJoin('documents as d', 'd.id', 'a.document_id')
    .innerJoin('users as r', 'r.id', 'a.requested_by')
    .select(['s.approver_id', 's.name', 'd.id', 'd.title', 'r.name as requester', 'a.requested_at'])
    .where('s.status', '=', '承認待ち')
    .execute();
  for (const o of open)
    await db.insertInto('notifications').values({ user_id: o.approver_id, title: `承認依頼：${o.title}`, body: `${o.requester} さんから承認依頼です（${o.name}）。`, link: `/documents/${o.id}?tab=approval`, created_at: o.requested_at }).execute();
}

async function seedActivity(c: Ctx) {
  const docs = await db.selectFrom('documents').select(['id', 'title', 'library_id', 'department_id', 'confidentiality', 'permission_mode']).execute();
  const libs = await db.selectFrom('library_permissions').selectAll().execute();
  const uniq = await db.selectFrom('document_permissions').selectAll().execute();
  const byKey = (k: string) => USERS.find((u) => u.key === k)!;
  const canRead = (uk: string, d: (typeof docs)[number]) => {
    const u = byKey(uk);
    if (u.role === 'admin' || u.role === 'auditor') return true;
    const mine = new Set(['all', `user:${c.userId[uk]}`, `dept:${c.deptId[u.dept]}`, `role:${u.role}`]);
    const grants = d.permission_mode === 'unique' ? uniq.filter((g) => g.document_id === d.id) : libs.filter((g) => g.library_id === d.library_id);
    return grants.some((g) => mine.has(g.principal));
  };
  // logins on working days
  for (let back = 45; back >= 1; back--) {
    const day = addDays(T, -back);
    if (weekday(day) === 0 || weekday(day) === 6) continue;
    for (const u of USERS) if (chance(0.85)) ev({ at: at(day, int(8, 9)), actorId: c.userId[u.key], action: 'ログイン', objectType: 'user', objectId: c.userId[u.key], objectLabel: u.name });
  }
  for (const [day, email] of [[addDays(T, -12), 'ogawa@fumibako.example'], [addDays(T, -12), 'ogawa@fumibako.example'], [addDays(T, -26), 'unknown@example.com'], [addDays(T, -26), 'admin@fumibako.example'], [addDays(T, -26), 'admin@fumibako.example'], [addDays(T, -3), 'sasaki@fumibako.example']] as const)
    ev({ at: at(work(day), 8), actorId: null, action: 'ログイン失敗', objectType: 'user', objectId: null, objectLabel: email });
  // downloads and views
  for (let i = 0; i < 1400; i++) {
    const u = pick(USERS);
    const d = pick(docs);
    if (!canRead(u.key, d)) continue;
    const when = at(work(addDays(T, -int(1, 90))), int(9, 18));
    const action = d.confidentiality === '機密' ? pick(['表示', '表示', 'ダウンロード']) : 'ダウンロード';
    ev({ at: when, actorId: c.userId[u.key], action, objectType: 'document', objectId: d.id, objectLabel: d.title, detail: { version: '1.0' } });
  }
  // attempts on documents outside one's permissions
  const secret = docs.filter((d) => d.confidentiality === '機密');
  for (let i = 0; i < 9; i++) {
    const u = pick(['ogawa', 'okamoto', 'sasaki', 'shimizu', 'saito', 'kondo']);
    const d = pick(secret);
    if (canRead(u, d)) continue;
    ev({ at: at(work(addDays(T, -int(1, 60))), int(9, 18)), actorId: c.userId[u], action: 'アクセス拒否', objectType: 'document', objectId: d.id, objectLabel: d.title, detail: { need: 'read', have: null } });
  }
  // property changes
  for (let i = 0; i < 40; i++) {
    const d = pick(docs.filter((x) => x.confidentiality !== '機密'));
    const u = pick(USERS.filter((x) => x.dept !== 'AUDIT' && canRead(x.key, d)));
    if (!u) continue;
    ev({ at: at(work(addDays(T, -int(1, 120))), int(9, 18)), actorId: c.userId[u.key], action: 'プロパティ変更', objectType: 'document', objectId: d.id, objectLabel: d.title, detail: { changes: { tags: { before: [], after: [pick(['重要', '要確認', '更新予定', '原本保管'])] } } } });
  }
}

// ------------------------------------------------------------------ run
const started = Date.now();
const c = await base();
const contracts = await seedContracts(c);
console.log(`契約 ${contracts.length} 件`);
await seedAttachments(c, contracts);
await seedPolicies(c);
await seedMinutes(c);
await seedReports(c, contracts);
await seedConfidential(c);
await seedAlertsAndFlows(c, contracts);
await seedActivity(c);
events.sort((a, b) => a.at!.getTime() - b.at!.getTime());
await auditBatch(events);
const docs = await db.selectFrom('documents').select(db.fn.countAll<number>().as('n')).executeTakeFirstOrThrow();
const versions = await db.selectFrom('versions').select(db.fn.countAll<number>().as('n')).executeTakeFirstOrThrow();
console.log(`文書 ${docs.n} 件・版 ${versions.n} 件・監査ログ ${events.length} 件`);
const indexed = await reindexAll();
console.log(`検索インデックス ${indexed} 件（${((Date.now() - started) / 1000).toFixed(0)} 秒）`);
await pool.end();
process.exit(0);
