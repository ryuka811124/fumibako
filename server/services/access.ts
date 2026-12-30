import { sql, type Expression, type ExpressionBuilder, type SqlBool } from 'kysely';
import { atLeast, documentGrants, effectiveLevel, principalsOf, type Grant, type Level, type Subject } from '../../shared/acl.js';
import { db } from '../db/db.js';
import type { DB, UserRow } from '../db/types.js';
import { audit } from './audit.js';

export type SessionUser = Pick<UserRow, 'id' | 'email' | 'name' | 'department_id' | 'role' | 'manager_id' | 'title'>;

export const subject = (u: SessionUser): Subject => ({ id: u.id, departmentId: u.department_id, role: u.role });
export const principals = (u: SessionUser) => principalsOf(subject(u));

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}

export async function libraryGrants(libraryId: number): Promise<Grant[]> {
  return db.selectFrom('library_permissions').select(['principal', 'level']).where('library_id', '=', libraryId).execute();
}

export async function ownGrants(documentId: number): Promise<Grant[]> {
  return db.selectFrom('document_permissions').select(['principal', 'level']).where('document_id', '=', documentId).execute();
}

/** The grants that decide who may open a document. */
export async function grantsOf(doc: { id: number; library_id: number; permission_mode: 'inherit' | 'unique' }): Promise<Grant[]> {
  return documentGrants(doc.permission_mode, doc.permission_mode === 'unique' ? [] : await libraryGrants(doc.library_id), doc.permission_mode === 'unique' ? await ownGrants(doc.id) : []);
}

export async function levelOn(u: SessionUser, doc: { id: number; library_id: number; permission_mode: 'inherit' | 'unique' }): Promise<Level | null> {
  const level = effectiveLevel(subject(u), await grantsOf(doc));
  if (level) return level;
  // someone on a document's approval route may read it, even from another department
  return (await approverIds(doc.id)).includes(u.id) ? 'read' : null;
}

/** Everyone who is or was an approver on the document's approval routes. */
export async function approverIds(documentId: number): Promise<number[]> {
  const rows = await db
    .selectFrom('approval_steps as s')
    .innerJoin('approvals as a', 'a.id', 's.approval_id')
    .select('s.approver_id')
    .distinct()
    .where('a.document_id', '=', documentId)
    .execute();
  return rows.map((r) => r.approver_id);
}

/**
 * Loads a document and checks the user may act on it. A refusal is recorded in the audit trail
 * and answered as "not found", so the response does not reveal that the document exists.
 */
export async function requireDocument(u: SessionUser, id: number, need: Level) {
  const doc = await db.selectFrom('documents').selectAll().where('id', '=', id).executeTakeFirst();
  if (!doc) throw new HttpError(404, '文書が見つかりません');
  const level = await levelOn(u, doc);
  if (!atLeast(level, need)) {
    await audit({ actorId: u.id, action: 'アクセス拒否', objectType: 'document', objectId: doc.id, objectLabel: doc.title, detail: { need, have: level } });
    throw new HttpError(level ? 403 : 404, level ? 'この操作の権限がありません' : '文書が見つかりません');
  }
  if (doc.deleted_at && need !== 'manage') throw new HttpError(404, '文書はごみ箱にあります');
  return { doc, level: level! };
}

/** A WHERE condition: documents the user may at least read. */
export function readable(u: SessionUser) {
  const mine = principals(u);
  return (eb: ExpressionBuilder<DB, 'documents'>): Expression<SqlBool> => {
    if (u.role === 'admin' || u.role === 'auditor') return sql<SqlBool>`true`;
    return eb.or([
      eb.and([
        eb('documents.permission_mode', '=', 'inherit'),
        eb.exists(eb.selectFrom('library_permissions as lp').select(sql`1`.as('x')).whereRef('lp.library_id', '=', 'documents.library_id').where('lp.principal', 'in', mine))
      ]),
      eb.and([
        eb('documents.permission_mode', '=', 'unique'),
        eb.exists(eb.selectFrom('document_permissions as dp').select(sql`1`.as('x')).whereRef('dp.document_id', '=', 'documents.id').where('dp.principal', 'in', mine))
      ]),
      eb.exists(
        eb
          .selectFrom('approval_steps as s')
          .innerJoin('approvals as a', 'a.id', 's.approval_id')
          .select(sql`1`.as('x'))
          .whereRef('a.document_id', '=', 'documents.id')
          .where('s.approver_id', '=', u.id)
      )
    ]);
  };
}

export async function readableLibraries(u: SessionUser): Promise<Map<number, Level>> {
  const libs = await db.selectFrom('libraries').select('id').execute();
  const grants = await db.selectFrom('library_permissions').selectAll().execute();
  const out = new Map<number, Level>();
  for (const l of libs) {
    const level = effectiveLevel(subject(u), grants.filter((g) => g.library_id === l.id));
    if (level) out.set(l.id, level);
  }
  return out;
}

export function requireRole(u: SessionUser, ...roles: SessionUser['role'][]) {
  if (!roles.includes(u.role)) throw new HttpError(403, 'この画面を使う権限がありません');
}
