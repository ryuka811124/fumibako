import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import { config } from '../config.js';
import type { DB } from './types.js';

// dates stay as YYYY-MM-DD strings; counts and amounts as numbers
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(20, (v) => Number(v));

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
export const db = new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });

const MIGRATIONS = path.join(config.root, 'server', 'db', 'migrations');

/** Applies the SQL files in order, once each. */
export async function migrate(): Promise<string[]> {
  await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`.execute(db);
  const done = new Set((await sql<{ name: string }>`select name from schema_migrations`.execute(db)).rows.map((r) => r.name));
  const applied: string[] = [];
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(file)) continue;
    const text = readFileSync(path.join(MIGRATIONS, file), 'utf8');
    await db.transaction().execute(async (tx) => {
      await sql.raw(text).execute(tx);
      await sql`insert into schema_migrations (name) values (${file})`.execute(tx);
    });
    applied.push(file);
  }
  return applied;
}

/** Drops everything (the audit trail cannot be truncated, so the schema goes). Seeding only. */
export async function resetSchema(): Promise<void> {
  await sql`drop schema public cascade`.execute(db);
  await sql`create schema public`.execute(db);
}
