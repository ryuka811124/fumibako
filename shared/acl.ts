/**
 * Access control. Permissions are granted to principals:
 *   'all', 'user:<id>', 'dept:<id>' (a department's members), 'role:<role>'.
 * A document uses its library's grants, or only its own when its permissions are unique
 * (confidential documents always have unique permissions).
 */
export type Level = 'read' | 'edit' | 'manage';
export type Role = 'admin' | 'legal' | 'manager' | 'member' | 'auditor';

export interface Grant {
  principal: string;
  level: Level;
}

export interface Subject {
  id: number;
  departmentId: number;
  role: Role;
}

const RANK: Record<Level, number> = { read: 1, edit: 2, manage: 3 };

export const atLeast = (have: Level | null, need: Level) => have !== null && RANK[have] >= RANK[need];

export function principalsOf(s: Subject): string[] {
  return ['all', `user:${s.id}`, `dept:${s.departmentId}`, `role:${s.role}`];
}

/** The strongest level the subject holds through the grants; admins manage and auditors read everything. */
export function effectiveLevel(s: Subject, grants: Grant[]): Level | null {
  if (s.role === 'admin') return 'manage';
  const mine = new Set(principalsOf(s));
  let best: Level | null = s.role === 'auditor' ? 'read' : null;
  for (const g of grants) {
    if (mine.has(g.principal) && (best === null || RANK[g.level] > RANK[best])) best = g.level;
  }
  return best;
}

/** The grants that decide access to a document. */
export function documentGrants(mode: 'inherit' | 'unique', libraryGrants: Grant[], ownGrants: Grant[]): Grant[] {
  return mode === 'unique' ? ownGrants : libraryGrants;
}

/** Principals that may read: stored with the document in the search index, so results are trimmed before they leave the engine. */
export function readers(grants: Grant[]): string[] {
  return [...new Set(['role:admin', 'role:auditor', ...grants.filter((g) => atLeast(g.level, 'read')).map((g) => g.principal)])].sort();
}

export const LEVEL_LABEL: Record<Level, string> = { read: '閲覧', edit: '編集', manage: 'フルコントロール' };

export function describePrincipal(p: string, names: { users: Map<number, string>; depts: Map<number, string> }): string {
  if (p === 'all') return '全社員';
  const [kind, id] = p.split(':');
  if (kind === 'user') return names.users.get(Number(id)) ?? `ユーザー #${id}`;
  if (kind === 'dept') return `${names.depts.get(Number(id)) ?? `部署 #${id}`}（部署）`;
  if (kind === 'role') return { admin: 'システム管理者', legal: '法務担当', manager: '管理職', member: '一般社員', auditor: '監査担当' }[id as Role] ?? id;
  return p;
}
