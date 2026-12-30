import { createHash } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import { db } from '../db/db.js';
import type { DB } from '../db/types.js';

/**
 * The audit trail is a hash chain: each event stores the previous event's hash and its own,
 * computed over a canonical form of the row. The table refuses UPDATE and DELETE (see the
 * migration), and verifyChain() finds the first row whose contents no longer match its hash.
 */
export const GENESIS = '0'.repeat(64);

export interface AuditInput {
  actorId: number | null;
  action: string;
  objectType: string;
  objectId?: number | null;
  objectLabel?: string;
  detail?: Record<string, unknown>;
  /** Only the seed sets this, to write history in the past. */
  at?: Date;
}

/** JSON with sorted keys, so the same data always gives the same bytes. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
    .join(',')}}`;
}

export interface ChainRow {
  at: Date;
  actor_id: number | null;
  action: string;
  object_type: string;
  object_id: number | null;
  object_label: string;
  detail: Record<string, unknown>;
}

export function eventHash(prev: string, row: ChainRow): string {
  const body = canonical({ at: row.at.toISOString(), actor: row.actor_id, action: row.action, type: row.object_type, id: row.object_id, label: row.object_label, detail: row.detail });
  return createHash('sha256').update(prev).update('\n').update(body).digest('hex');
}

const LOCK = 711_001;

/** Appends one event. Pass the transaction that makes the change, so both commit or neither. */
export async function audit(input: AuditInput, tx?: Kysely<DB>): Promise<void> {
  const run = async (t: Kysely<DB>) => {
    await sql`select pg_advisory_xact_lock(${LOCK})`.execute(t);
    const last = await t.selectFrom('audit_events').select('hash').orderBy('id', 'desc').limit(1).executeTakeFirst();
    const row: ChainRow = {
      // milliseconds only, so the time read back from the database gives the same hash
      at: new Date(Math.floor((input.at ?? new Date()).getTime())),
      actor_id: input.actorId,
      action: input.action,
      object_type: input.objectType,
      object_id: input.objectId ?? null,
      object_label: input.objectLabel ?? '',
      detail: input.detail ?? {}
    };
    const prev = last?.hash ?? GENESIS;
    await t
      .insertInto('audit_events')
      .values({ ...row, detail: JSON.stringify(row.detail), prev_hash: prev, hash: eventHash(prev, row) })
      .execute();
  };
  if (tx) await run(tx);
  else await db.transaction().execute(run);
}

/** Appends many events in one go (the seed's history), in the order given. */
export async function auditBatch(inputs: AuditInput[]): Promise<void> {
  await db.transaction().execute(async (t) => {
    await sql`select pg_advisory_xact_lock(${LOCK})`.execute(t);
    const last = await t.selectFrom('audit_events').select('hash').orderBy('id', 'desc').limit(1).executeTakeFirst();
    let prev = last?.hash ?? GENESIS;
    const rows = inputs.map((input) => {
      const row: ChainRow = {
        at: new Date(Math.floor((input.at ?? new Date()).getTime())),
        actor_id: input.actorId,
        action: input.action,
        object_type: input.objectType,
        object_id: input.objectId ?? null,
        object_label: input.objectLabel ?? '',
        detail: input.detail ?? {}
      };
      const hash = eventHash(prev, row);
      const out = { ...row, detail: JSON.stringify(row.detail), prev_hash: prev, hash };
      prev = hash;
      return out;
    });
    for (let i = 0; i < rows.length; i += 1000) await t.insertInto('audit_events').values(rows.slice(i, i + 1000)).execute();
  });
}

export interface ChainCheck {
  ok: boolean;
  checked: number;
  /** The first event whose hash or link does not match. */
  brokenAt: string | null;
  reason: string | null;
}

export async function verifyChain(): Promise<ChainCheck> {
  let prev = GENESIS;
  let checked = 0;
  let after = '0';
  for (;;) {
    const rows = await db
      .selectFrom('audit_events')
      .selectAll()
      .where(sql<boolean>`id > ${after}::bigint`)
      .orderBy('id')
      .limit(5000)
      .execute();
    if (rows.length === 0) break;
    for (const r of rows) {
      if (r.prev_hash !== prev) return { ok: false, checked, brokenAt: String(r.id), reason: '前の記録とのつながりが切れています' };
      const expect = eventHash(prev, { ...r, at: new Date(r.at), detail: r.detail as Record<string, unknown> });
      if (expect !== r.hash) return { ok: false, checked, brokenAt: String(r.id), reason: '記録の内容がハッシュと一致しません' };
      prev = r.hash;
      checked++;
      after = String(r.id);
    }
  }
  return { ok: true, checked, brokenAt: null, reason: null };
}
