import type { Kysely } from 'kysely';
import type { Grant } from '../../shared/acl.js';
import { compareDesc, isDraft, label, nextVersion, type VersionNo } from '../../shared/versions.js';
import { config } from '../config.js';
import { db } from '../db/db.js';
import type { Confidentiality, DB, DocMetadata } from '../db/types.js';
import { HttpError, requireDocument, type SessionUser } from './access.js';
import { audit } from './audit.js';
import { extractText } from './extract.js';
import { reindex } from './search.js';
import { mimeOf, putBlob, readBlob } from './storage.js';

export interface Upload {
  fileName: string;
  bytes: Buffer;
}

/** Checks the file and stores it; returns what a version row needs. */
export async function storeUpload(f: Upload) {
  if (f.bytes.byteLength === 0) throw new HttpError(400, 'ファイルが空です');
  if (f.bytes.byteLength > config.maxUploadBytes) throw new HttpError(400, 'ファイルは 25MB までです');
  const mime = mimeOf(f.fileName, f.bytes.subarray(0, 8));
  if (!mime) throw new HttpError(400, 'この形式のファイルは登録できません（PDF・Word・Excel・テキスト・画像）');
  const sha = await putBlob(f.bytes, mime);
  const text = await extractText(f.bytes, mime);
  return { sha, mime, text, fileName: f.fileName.replace(/[\\/]/g, '_').slice(0, 200) };
}

/** The document's metadata as stored with each version (what the version history shows). */
export async function metadataOf(documentId: number, tx: Kysely<DB> = db): Promise<DocMetadata> {
  const d = await tx
    .selectFrom('documents as d')
    .innerJoin('document_types as t', 't.id', 'd.type_id')
    .innerJoin('departments as dep', 'dep.id', 'd.department_id')
    .leftJoin('partners as p', 'p.id', 'd.partner_id')
    .leftJoin('contracts as c', 'c.id', 'd.contract_id')
    .select(['d.title', 'd.description', 'd.confidentiality', 'd.tags', 'd.status', 't.name as type', 'dep.name as department', 'p.name as partner', 'c.number as contract', 'c.start_date', 'c.end_date', 'c.amount', 'c.status as contract_status'])
    .where('d.id', '=', documentId)
    .executeTakeFirstOrThrow();
  const meta: DocMetadata = {
    title: d.title,
    type: d.type,
    department: d.department,
    partner: d.partner,
    contract: d.contract,
    confidentiality: d.confidentiality,
    tags: d.tags,
    description: d.description,
    status: d.status
  };
  if (d.contract) Object.assign(meta, { contractStart: d.start_date, contractEnd: d.end_date, amount: d.amount, contractStatus: d.contract_status });
  return meta;
}

async function latestVersion(documentId: number, tx: Kysely<DB> = db): Promise<VersionNo | null> {
  const vs = await tx.selectFrom('versions').select(['major', 'minor']).where('document_id', '=', documentId).execute();
  return vs.sort(compareDesc)[0] ?? null;
}

export interface NewDocument {
  libraryId: number;
  typeId: number;
  title: string;
  description?: string;
  departmentId: number;
  partnerId?: number | null;
  contractId?: number | null;
  confidentiality?: Confidentiality;
  tags?: string[];
  comment?: string;
}

/** A new document and its first version: 0.1 when the type needs approval, otherwise 1.0. */
export async function createDocument(u: SessionUser, input: NewDocument, file: Upload, tx0?: Kysely<DB>) {
  const stored = await storeUpload(file);
  const type = await db.selectFrom('document_types').selectAll().where('id', '=', input.typeId).executeTakeFirst();
  if (!type) throw new HttpError(400, '文書種別を選んでください');
  const run = async (tx: Kysely<DB>) => {
    const confidential = input.confidentiality === '機密';
    const doc = await tx
      .insertInto('documents')
      .values({
        library_id: input.libraryId,
        type_id: input.typeId,
        title: input.title.trim(),
        description: input.description?.trim() ?? '',
        department_id: input.departmentId,
        partner_id: input.partnerId ?? null,
        contract_id: input.contractId ?? null,
        confidentiality: input.confidentiality ?? '社内',
        tags: input.tags ?? [],
        permission_mode: confidential ? 'unique' : 'inherit',
        status: type.requires_approval ? '下書き' : '承認済',
        created_by: u.id
      })
      .returning(['id', 'title'])
      .executeTakeFirstOrThrow();
    if (confidential) {
      // a confidential document starts readable only by its author and legal
      await tx
        .insertInto('document_permissions')
        .values([
          { document_id: doc.id, principal: `user:${u.id}`, level: 'manage' },
          { document_id: doc.id, principal: 'role:legal', level: 'edit' }
        ])
        .execute();
    }
    const no = nextVersion(null, type.requires_approval ? 'minor' : 'major');
    const v = await tx
      .insertInto('versions')
      .values({ document_id: doc.id, ...no, file_name: stored.fileName, sha256: stored.sha, text_content: stored.text, comment: input.comment?.trim() || '新規作成', metadata: JSON.stringify(await metadataOf(doc.id, tx)), created_by: u.id })
      .returning('id')
      .executeTakeFirstOrThrow();
    await tx.updateTable('documents').set({ current_version_id: v.id, published_version_id: isDraft(no) ? null : v.id }).where('id', '=', doc.id).execute();
    await audit({ actorId: u.id, action: '登録', objectType: 'document', objectId: doc.id, objectLabel: doc.title, detail: { version: label(no), file: stored.fileName, sha256: stored.sha } }, tx);
    return { id: doc.id, version: label(no), text: stored.text };
  };
  const out = tx0 ? await run(tx0) : await db.transaction().execute(run);
  if (!tx0) await reindex([out.id]);
  return out;
}

/**
 * Saves a new version. Documents whose type needs approval get a minor (draft) version; the
 * major version comes from approval. Saving also checks the document in, if it was checked out.
 */
export async function addVersion(u: SessionUser, documentId: number, file: Upload, comment: string, kind: 'minor' | 'major' = 'minor') {
  const { doc } = await requireDocument(u, documentId, 'edit');
  if (doc.checked_out_by && doc.checked_out_by !== u.id) throw new HttpError(409, 'ほかの人がチェックアウトしています');
  if (doc.status === '承認待ち') throw new HttpError(409, '承認待ちの間は新しい版を保存できません');
  const type = await db.selectFrom('document_types').select('requires_approval').where('id', '=', doc.type_id).executeTakeFirstOrThrow();
  if (kind === 'major' && type.requires_approval) throw new HttpError(400, 'この種別は承認を経て版が確定します（下書きとして保存してください）');
  const stored = await storeUpload(file);
  const out = await db.transaction().execute(async (tx) => {
    const no = nextVersion(await latestVersion(documentId, tx), kind);
    const status = type.requires_approval ? (doc.status === '差戻し' ? '差戻し' : '下書き') : '承認済';
    await tx.updateTable('documents').set({ status, updated_at: new Date() }).where('id', '=', documentId).execute();
    const v = await tx
      .insertInto('versions')
      .values({ document_id: documentId, ...no, file_name: stored.fileName, sha256: stored.sha, text_content: stored.text, comment: comment.trim(), metadata: JSON.stringify(await metadataOf(documentId, tx)), created_by: u.id })
      .returning('id')
      .executeTakeFirstOrThrow();
    await tx
      .updateTable('documents')
      .set({ current_version_id: v.id, checked_out_by: null, checked_out_at: null, ...(isDraft(no) ? {} : { published_version_id: v.id }) })
      .where('id', '=', documentId)
      .execute();
    await audit({ actorId: u.id, action: '新しい版', objectType: 'document', objectId: documentId, objectLabel: doc.title, detail: { version: label(no), file: stored.fileName, sha256: stored.sha, comment: comment.trim() } }, tx);
    return { versionId: v.id, version: label(no) };
  });
  await reindex([documentId]);
  return out;
}

export async function checkOut(u: SessionUser, documentId: number) {
  const { doc } = await requireDocument(u, documentId, 'edit');
  if (doc.checked_out_by) throw new HttpError(409, doc.checked_out_by === u.id ? 'すでにチェックアウトしています' : 'ほかの人がチェックアウトしています');
  if (doc.status === '承認待ち') throw new HttpError(409, '承認待ちの文書はチェックアウトできません');
  await db.transaction().execute(async (tx) => {
    await tx.updateTable('documents').set({ checked_out_by: u.id, checked_out_at: new Date() }).where('id', '=', documentId).execute();
    await audit({ actorId: u.id, action: 'チェックアウト', objectType: 'document', objectId: documentId, objectLabel: doc.title }, tx);
  });
}

/** Releases the lock without saving. The person who checked out, or anyone with full control, may do it. */
export async function discardCheckOut(u: SessionUser, documentId: number) {
  const { doc, level } = await requireDocument(u, documentId, 'edit');
  if (!doc.checked_out_by) throw new HttpError(409, 'チェックアウトされていません');
  if (doc.checked_out_by !== u.id && level !== 'manage') throw new HttpError(403, 'チェックアウトした本人かフルコントロールの権限が必要です');
  await db.transaction().execute(async (tx) => {
    await tx.updateTable('documents').set({ checked_out_by: null, checked_out_at: null }).where('id', '=', documentId).execute();
    await audit({ actorId: u.id, action: 'チェックアウトの破棄', objectType: 'document', objectId: documentId, objectLabel: doc.title, detail: { heldBy: doc.checked_out_by } }, tx);
  });
}

/** An old version becomes the newest draft again; the history keeps everything in between. */
export async function restoreVersion(u: SessionUser, documentId: number, versionId: number) {
  const { doc } = await requireDocument(u, documentId, 'edit');
  if (doc.checked_out_by && doc.checked_out_by !== u.id) throw new HttpError(409, 'ほかの人がチェックアウトしています');
  if (doc.status === '承認待ち') throw new HttpError(409, '承認待ちの間は復元できません');
  const old = await db.selectFrom('versions').selectAll().where('id', '=', versionId).where('document_id', '=', documentId).executeTakeFirst();
  if (!old) throw new HttpError(404, '版が見つかりません');
  const out = await db.transaction().execute(async (tx) => {
    const no = nextVersion(await latestVersion(documentId, tx), 'minor');
    const v = await tx
      .insertInto('versions')
      .values({ document_id: documentId, ...no, file_name: old.file_name, sha256: old.sha256, text_content: old.text_content, comment: `版 ${label(old)} を復元`, metadata: JSON.stringify(await metadataOf(documentId, tx)), created_by: u.id })
      .returning('id')
      .executeTakeFirstOrThrow();
    await tx.updateTable('documents').set({ current_version_id: v.id, checked_out_by: null, checked_out_at: null, status: '下書き', updated_at: new Date() }).where('id', '=', documentId).execute();
    await audit({ actorId: u.id, action: '版の復元', objectType: 'document', objectId: documentId, objectLabel: doc.title, detail: { from: label(old), version: label(no) } }, tx);
    return { version: label(no) };
  });
  await reindex([documentId]);
  return out;
}

export interface MetadataPatch {
  title?: string;
  description?: string;
  typeId?: number;
  partnerId?: number | null;
  confidentiality?: Confidentiality;
  tags?: string[];
}

export async function updateMetadata(u: SessionUser, documentId: number, patch: MetadataPatch) {
  const { doc } = await requireDocument(u, documentId, 'edit');
  if (doc.status === '承認待ち') throw new HttpError(409, '承認待ちの間は変更できません');
  if (patch.title !== undefined && !patch.title.trim()) throw new HttpError(400, 'タイトルを入力してください');
  const before = await metadataOf(documentId);
  await db.transaction().execute(async (tx) => {
    await tx
      .updateTable('documents')
      .set({
        ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
        ...(patch.description !== undefined ? { description: patch.description.trim() } : {}),
        ...(patch.typeId !== undefined ? { type_id: patch.typeId } : {}),
        ...(patch.partnerId !== undefined ? { partner_id: patch.partnerId } : {}),
        ...(patch.confidentiality !== undefined ? { confidentiality: patch.confidentiality } : {}),
        ...(patch.tags !== undefined ? { tags: [...new Set(patch.tags.map((t) => t.trim()).filter(Boolean))].slice(0, 12) } : {}),
        updated_at: new Date()
      })
      .where('id', '=', documentId)
      .execute();
    if (patch.confidentiality === '機密' && doc.permission_mode === 'inherit') await makeUnique(tx, doc, u.id);
    const after = await metadataOf(documentId, tx);
    const changes = Object.fromEntries(
      Object.keys(after)
        .filter((k) => JSON.stringify(after[k]) !== JSON.stringify(before[k]))
        .map((k) => [k, { before: before[k], after: after[k] }])
    );
    await audit({ actorId: u.id, action: 'プロパティ変更', objectType: 'document', objectId: documentId, objectLabel: after.title, detail: { changes } }, tx);
  });
  await reindex([documentId]);
}

/** Copies the library's grants to the document (plus its author), so it can be narrowed from there. */
async function makeUnique(tx: Kysely<DB>, doc: { id: number; library_id: number; created_by: number }, actor: number) {
  const lib = await tx.selectFrom('library_permissions').select(['principal', 'level']).where('library_id', '=', doc.library_id).execute();
  const rows = [...lib.filter((g) => g.principal !== 'all'), { principal: `user:${doc.created_by}`, level: 'manage' as const }, { principal: `user:${actor}`, level: 'manage' as const }];
  const unique = [...new Map(rows.map((g) => [g.principal, g])).values()];
  await tx.insertInto('document_permissions').values(unique.map((g) => ({ document_id: doc.id, ...g }))).onConflict((oc) => oc.doNothing()).execute();
  await tx.updateTable('documents').set({ permission_mode: 'unique' }).where('id', '=', doc.id).execute();
}

/** Replaces the document's own permissions (full control needed). Confidential documents cannot inherit. */
export async function setPermissions(u: SessionUser, documentId: number, mode: 'inherit' | 'unique', grants: Grant[]) {
  const { doc } = await requireDocument(u, documentId, 'manage');
  if (mode === 'inherit' && doc.confidentiality === '機密') throw new HttpError(400, '機密文書はライブラリの権限を継承できません');
  if (mode === 'unique' && !grants.some((g) => g.level === 'manage')) throw new HttpError(400, 'フルコントロールの人を1人以上残してください');
  const before = await db.selectFrom('document_permissions').select(['principal', 'level']).where('document_id', '=', documentId).execute();
  await db.transaction().execute(async (tx) => {
    await tx.deleteFrom('document_permissions').where('document_id', '=', documentId).execute();
    if (mode === 'unique' && grants.length) await tx.insertInto('document_permissions').values(grants.map((g) => ({ document_id: documentId, ...g }))).execute();
    await tx.updateTable('documents').set({ permission_mode: mode }).where('id', '=', documentId).execute();
    await audit({ actorId: u.id, action: '権限変更', objectType: 'document', objectId: documentId, objectLabel: doc.title, detail: { mode, before, after: mode === 'unique' ? grants : [] } }, tx);
  });
  await reindex([documentId]);
}

export async function moveToTrash(u: SessionUser, documentId: number) {
  const { doc } = await requireDocument(u, documentId, 'manage');
  if (doc.legal_hold) throw new HttpError(409, 'リーガルホールド中の文書は削除できません');
  if (doc.status === '承認待ち') throw new HttpError(409, '承認待ちの文書は削除できません');
  await db.transaction().execute(async (tx) => {
    await tx.updateTable('documents').set({ deleted_at: new Date(), deleted_by: u.id, checked_out_by: null, checked_out_at: null }).where('id', '=', documentId).execute();
    await audit({ actorId: u.id, action: '削除（ごみ箱へ）', objectType: 'document', objectId: documentId, objectLabel: doc.title }, tx);
  });
  await reindex([documentId]);
}

/** Disposal at the end of the retention period (legal). The document goes to the trash, never straight away. */
export async function disposeDocument(u: SessionUser, documentId: number, reason: string) {
  if (u.role !== 'legal' && u.role !== 'admin') throw new HttpError(403, '廃棄は法務担当が行います');
  const doc = await db.selectFrom('documents').selectAll().where('id', '=', documentId).executeTakeFirst();
  if (!doc || doc.deleted_at) throw new HttpError(404, '文書が見つかりません');
  if (doc.legal_hold) throw new HttpError(409, 'リーガルホールド中の文書は廃棄できません');
  if (doc.status === '承認待ち') throw new HttpError(409, '承認待ちの文書は廃棄できません');
  await db.transaction().execute(async (tx) => {
    await tx.updateTable('documents').set({ deleted_at: new Date(), deleted_by: u.id, checked_out_by: null, checked_out_at: null }).where('id', '=', documentId).execute();
    await audit({ actorId: u.id, action: '廃棄（保存期間満了）', objectType: 'document', objectId: documentId, objectLabel: doc.title, detail: { reason: reason.trim() } }, tx);
  });
  await reindex([documentId]);
}

export async function restoreFromTrash(u: SessionUser, documentId: number) {
  const { doc } = await requireDocument(u, documentId, 'manage');
  if (!doc.deleted_at) throw new HttpError(409, 'ごみ箱にありません');
  await db.transaction().execute(async (tx) => {
    await tx.updateTable('documents').set({ deleted_at: null, deleted_by: null }).where('id', '=', documentId).execute();
    await audit({ actorId: u.id, action: 'ごみ箱から復元', objectType: 'document', objectId: documentId, objectLabel: doc.title }, tx);
  });
  await reindex([documentId]);
}

export async function setLegalHold(u: SessionUser, documentId: number, hold: boolean, reason: string) {
  if (u.role !== 'legal' && u.role !== 'admin') throw new HttpError(403, 'リーガルホールドは法務担当が設定します');
  const { doc } = await requireDocument(u, documentId, 'read');
  if (hold && !reason.trim()) throw new HttpError(400, '理由を入力してください');
  await db.transaction().execute(async (tx) => {
    await tx.updateTable('documents').set({ legal_hold: hold }).where('id', '=', documentId).execute();
    await audit({ actorId: u.id, action: hold ? 'リーガルホールド設定' : 'リーガルホールド解除', objectType: 'document', objectId: documentId, objectLabel: doc.title, detail: { reason: reason.trim() } }, tx);
  });
}

/** A version's file, after checking access; every download is recorded. */
export async function versionFile(u: SessionUser, documentId: number, versionId: number, purpose: '表示' | 'ダウンロード') {
  const { doc } = await requireDocument(u, documentId, 'read');
  const v = await db
    .selectFrom('versions as v')
    .innerJoin('blobs as b', 'b.sha256', 'v.sha256')
    .select(['v.id', 'v.major', 'v.minor', 'v.file_name', 'v.sha256', 'b.mime', 'b.size'])
    .where('v.id', '=', versionId)
    .where('v.document_id', '=', documentId)
    .executeTakeFirst();
  if (!v) throw new HttpError(404, '版が見つかりません');
  if (purpose === 'ダウンロード' || doc.confidentiality === '機密')
    await audit({ actorId: u.id, action: purpose, objectType: 'document', objectId: documentId, objectLabel: doc.title, detail: { version: label(v), file: v.file_name } });
  return { ...v, bytes: await readBlob(v.sha256) };
}
