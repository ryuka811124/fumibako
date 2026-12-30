import { sql } from 'kysely';
import { extractTerms, suggestTypes } from '../../shared/classify.js';
import { isDay, type Day } from '../../shared/dates.js';
import { db } from '../db/db.js';
import type { Confidentiality, ContractRow } from '../db/types.js';
import { HttpError, type SessionUser } from './access.js';
import { audit } from './audit.js';
import { createDocument, type Upload } from './documents.js';
import { extractText } from './extract.js';
import { reindex } from './search.js';
import { getSettings } from './settings.js';
import { mimeOf } from './storage.js';

const norm = (s: string) => s.normalize('NFKC').replace(/\s/g, '').replace(/(株式会社|合同会社|有限会社|\(株\)|㈱)/g, '');

/**
 * Reads an uploaded contract before anything is saved: the likely type, the terms found in the text
 * and the partner already on file with the same name. The user confirms every value.
 */
export async function analyzeContract(file: Upload) {
  const mime = mimeOf(file.fileName, file.bytes.subarray(0, 8));
  if (!mime) throw new HttpError(400, 'この形式のファイルは読み取れません');
  const text = await extractText(file.bytes, mime);
  const cfg = await getSettings();
  const terms = extractTerms(text, cfg.ownCompany);
  const title = (text.split('\n').map((l) => l.trim()).find((l) => l.length >= 3 && l.length <= 40 && /契約|覚書|書$/.test(l)) ?? file.fileName.replace(/\.[^.]+$/, '')).replace(/\s+/g, '');
  const types = suggestTypes(title, text);
  const typeRows = await db.selectFrom('document_types').select(['id', 'code', 'name', 'is_contract']).execute();
  let partner: { id: number; name: string } | null = null;
  if (terms.partner) {
    const all = await db.selectFrom('partners').select(['id', 'name']).execute();
    partner = all.find((p) => norm(p.name) === norm(terms.partner!)) ?? null;
  }
  return {
    title,
    textLength: text.length,
    excerpt: text.slice(0, 600),
    types: types.map((t) => ({ ...t, id: typeRows.find((r) => r.code === t.code)?.id ?? null })),
    terms,
    partner,
    noText: text.trim().length === 0
  };
}

/** CT-YYYY-NNNN, numbered within the year of the start date. */
async function nextNumber(year: number, tx = db) {
  await sql`select pg_advisory_xact_lock(711002)`.execute(tx);
  const last = await tx.selectFrom('contracts').select('number').where('number', 'like', `CT-${year}-%`).orderBy('number', 'desc').limit(1).executeTakeFirst();
  const n = last ? Number(last.number.slice(8)) + 1 : 1;
  return `CT-${year}-${String(n).padStart(4, '0')}`;
}

export interface NewContract {
  title: string;
  partnerId: number | null;
  partnerName: string | null;
  departmentId: number;
  ownerId: number;
  typeId: number;
  startDate: Day;
  endDate: Day | null;
  amount: number | null;
  autoRenew: boolean;
  renewalMonths: number | null;
  noticeDays: number | null;
  notes: string;
  confidentiality: Confidentiality;
}

function checkTerms(c: Pick<NewContract, 'startDate' | 'endDate' | 'autoRenew' | 'renewalMonths' | 'noticeDays' | 'amount'>) {
  if (!isDay(c.startDate)) throw new HttpError(400, '開始日を入力してください');
  if (c.endDate !== null && !isDay(c.endDate)) throw new HttpError(400, '終了日が正しくありません');
  if (c.endDate && c.endDate < c.startDate) throw new HttpError(400, '終了日は開始日より後にしてください');
  if (c.autoRenew && (!c.endDate || !c.renewalMonths)) throw new HttpError(400, '自動更新には終了日と更新期間が必要です');
  if (c.noticeDays !== null && (c.noticeDays < 1 || c.noticeDays > 365)) throw new HttpError(400, '更新拒絶の通知期限は 1〜365 日で入力してください');
  if (c.amount !== null && (c.amount < 0 || !Number.isSafeInteger(c.amount))) throw new HttpError(400, '金額が正しくありません');
}

/** Registers a contract and its signed document together (the contract starts as a draft until approved). */
export async function createContract(u: SessionUser, input: NewContract, file: Upload) {
  checkTerms(input);
  if (!input.title.trim()) throw new HttpError(400, '契約名を入力してください');
  const type = await db.selectFrom('document_types').selectAll().where('id', '=', input.typeId).executeTakeFirst();
  if (!type?.is_contract) throw new HttpError(400, '契約の種別を選んでください');
  const lib = await db.selectFrom('libraries').select('id').where('department_id', '=', input.departmentId).executeTakeFirst();
  if (!lib) throw new HttpError(400, 'この部署の文書ライブラリがありません');
  if (u.role !== 'legal' && u.role !== 'admin' && input.departmentId !== u.department_id) throw new HttpError(403, '自部署の契約だけ登録できます');

  const out = await db.transaction().execute(async (tx) => {
    let partnerId = input.partnerId;
    if (!partnerId) {
      const name = input.partnerName?.trim();
      if (!name) throw new HttpError(400, '相手先を選ぶか入力してください');
      const existing = (await tx.selectFrom('partners').select(['id', 'name']).execute()).find((p) => norm(p.name) === norm(name));
      partnerId = existing
        ? existing.id
        : (await tx.insertInto('partners').values({ name }).returning('id').executeTakeFirstOrThrow()).id;
      if (!existing) await audit({ actorId: u.id, action: '取引先登録', objectType: 'partner', objectId: partnerId, objectLabel: name }, tx);
    }
    const number = await nextNumber(Number(input.startDate.slice(0, 4)), tx);
    const c = await tx
      .insertInto('contracts')
      .values({
        number,
        title: input.title.trim(),
        partner_id: partnerId,
        department_id: input.departmentId,
        owner_id: input.ownerId,
        type_id: input.typeId,
        start_date: input.startDate,
        end_date: input.endDate,
        amount: input.amount,
        auto_renew: input.autoRenew,
        renewal_months: input.autoRenew ? input.renewalMonths : null,
        notice_days: input.noticeDays,
        status: '下書き',
        notes: input.notes.trim(),
        created_by: u.id
      })
      .returning(['id', 'number'])
      .executeTakeFirstOrThrow();
    await audit({ actorId: u.id, action: '契約登録', objectType: 'contract', objectId: c.id, objectLabel: `${number} ${input.title.trim()}`, detail: { partnerId, amount: input.amount, startDate: input.startDate, endDate: input.endDate, autoRenew: input.autoRenew } }, tx);
    const doc = await createDocument(
      u,
      { libraryId: lib.id, typeId: input.typeId, title: input.title, departmentId: input.departmentId, partnerId, contractId: c.id, confidentiality: input.confidentiality, comment: '契約書の登録' },
      file,
      tx
    );
    return { id: c.id, number, documentId: doc.id };
  });
  await reindex([out.documentId]);
  return out;
}

/** Who may change a contract: its owner, legal, admins, and the manager of its department. */
export function canEditContract(u: SessionUser, c: Pick<ContractRow, 'owner_id' | 'department_id'>) {
  return u.role === 'admin' || u.role === 'legal' || c.owner_id === u.id || (u.role === 'manager' && u.department_id === c.department_id);
}

/** Who may see a contract: its department, legal, admins and auditors. */
export function canSeeContract(u: SessionUser, c: Pick<ContractRow, 'owner_id' | 'department_id'>) {
  return u.role === 'admin' || u.role === 'legal' || u.role === 'auditor' || c.owner_id === u.id || c.department_id === u.department_id;
}

export async function requireContract(u: SessionUser, id: number, edit = false) {
  const c = await db.selectFrom('contracts').selectAll().where('id', '=', id).executeTakeFirst();
  if (!c || !canSeeContract(u, c)) throw new HttpError(404, '契約が見つかりません');
  if (edit && !canEditContract(u, c)) throw new HttpError(403, 'この契約を変更する権限がありません');
  return c;
}

const contractDocs = async (contractId: number) => (await db.selectFrom('documents').select('id').where('contract_id', '=', contractId).execute()).map((d) => d.id);

export interface ContractPatch {
  title?: string;
  ownerId?: number;
  startDate?: Day;
  endDate?: Day | null;
  amount?: number | null;
  autoRenew?: boolean;
  renewalMonths?: number | null;
  noticeDays?: number | null;
  notes?: string;
}

export async function updateContract(u: SessionUser, id: number, patch: ContractPatch) {
  const c = await requireContract(u, id, true);
  if (c.status === '満了' || c.status === '解約') throw new HttpError(409, `${c.status}の契約は変更できません`);
  const next = {
    startDate: patch.startDate ?? c.start_date,
    endDate: patch.endDate === undefined ? c.end_date : patch.endDate,
    autoRenew: patch.autoRenew ?? c.auto_renew,
    renewalMonths: patch.renewalMonths === undefined ? c.renewal_months : patch.renewalMonths,
    noticeDays: patch.noticeDays === undefined ? c.notice_days : patch.noticeDays,
    amount: patch.amount === undefined ? c.amount : patch.amount
  };
  checkTerms(next);
  const row = {
    title: patch.title?.trim() || c.title,
    owner_id: patch.ownerId ?? c.owner_id,
    start_date: next.startDate,
    end_date: next.endDate,
    amount: next.amount,
    auto_renew: next.autoRenew,
    renewal_months: next.autoRenew ? next.renewalMonths : null,
    notice_days: next.noticeDays,
    notes: patch.notes?.trim() ?? c.notes
  };
  const changes = Object.fromEntries(
    Object.entries(row)
      .filter(([k, v]) => JSON.stringify(v) !== JSON.stringify((c as Record<string, unknown>)[k]))
      .map(([k, v]) => [k, { before: (c as Record<string, unknown>)[k], after: v }])
  );
  if (Object.keys(changes).length === 0) return;
  await db.transaction().execute(async (tx) => {
    await tx.updateTable('contracts').set({ ...row, updated_at: new Date() }).where('id', '=', id).execute();
    await audit({ actorId: u.id, action: '契約変更', objectType: 'contract', objectId: id, objectLabel: `${c.number} ${row.title}`, detail: { changes } }, tx);
  });
  await reindex(await contractDocs(id));
}

/** Ends a contract early (cancellation agreed or notice given). */
export async function terminateContract(u: SessionUser, id: number, on: Day, reason: string) {
  const c = await requireContract(u, id, true);
  if (c.status !== '有効') throw new HttpError(409, '有効な契約だけ解約できます');
  if (!isDay(on) || on < c.start_date) throw new HttpError(400, '解約日が正しくありません');
  if (!reason.trim()) throw new HttpError(400, '理由を入力してください');
  await db.transaction().execute(async (tx) => {
    await tx.updateTable('contracts').set({ status: '解約', end_date: on, updated_at: new Date() }).where('id', '=', id).execute();
    await audit({ actorId: u.id, action: '解約', objectType: 'contract', objectId: id, objectLabel: `${c.number} ${c.title}`, detail: { on, reason: reason.trim(), endDate: c.end_date } }, tx);
  });
  await reindex(await contractDocs(id));
}

/** Extends a fixed-term contract to a new end date (after a renewal agreement). Alerts start again for the new date. */
export async function renewContract(u: SessionUser, id: number, newEnd: Day, note: string) {
  const c = await requireContract(u, id, true);
  if (c.status !== '有効') throw new HttpError(409, '有効な契約だけ更新できます');
  if (!isDay(newEnd) || (c.end_date && newEnd <= c.end_date)) throw new HttpError(400, '新しい終了日は今の終了日より後にしてください');
  await db.transaction().execute(async (tx) => {
    await tx.updateTable('contracts').set({ status: '有効', end_date: newEnd, updated_at: new Date() }).where('id', '=', id).execute();
    await audit({ actorId: u.id, action: '契約更新', objectType: 'contract', objectId: id, objectLabel: `${c.number} ${c.title}`, detail: { endDate: c.end_date, newEndDate: newEnd, note: note.trim() } }, tx);
  });
  await reindex(await contractDocs(id));
}
