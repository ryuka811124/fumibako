import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import '@fastify/cookie';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { db } from './db/db.js';
import { HttpError, type SessionUser } from './services/access.js';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export const COOKIE = 'fumibako_session';
const HOURS = 12;

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, 32);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [kind, salt, key] = stored.split('$');
  if (kind !== 'scrypt' || !salt || !key) return false;
  const want = Buffer.from(key, 'base64');
  const got = await scrypt(pw, Buffer.from(salt, 'base64'), want.length);
  return timingSafeEqual(want, got);
}

export async function login(email: string, password: string) {
  const u = await db.selectFrom('users').selectAll().where('email', '=', email.trim().toLowerCase()).where('active', '=', true).executeTakeFirst();
  // the same answer, and roughly the same time, whether or not the address exists
  const ok = await verifyPassword(password, u?.password_hash ?? 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
  if (!u || !ok) return null;
  const token = randomBytes(32).toString('base64url');
  await db.insertInto('sessions').values({ token, user_id: u.id, expires_at: new Date(Date.now() + HOURS * 3600_000) }).execute();
  return { token, user: u };
}

export async function logout(token: string | undefined) {
  if (token) await db.deleteFrom('sessions').where('token', '=', token).execute();
}

export async function sessionUser(token: string | undefined): Promise<SessionUser | null> {
  if (!token) return null;
  const r = await db
    .selectFrom('sessions as s')
    .innerJoin('users as u', 'u.id', 's.user_id')
    .select(['u.id', 'u.email', 'u.name', 'u.department_id', 'u.role', 'u.manager_id', 'u.title'])
    .where('s.token', '=', token)
    .where('s.expires_at', '>', new Date())
    .where('u.active', '=', true)
    .executeTakeFirst();
  return r ?? null;
}

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
  }
}

/** For routes behind the login. */
export function me(req: FastifyRequest): SessionUser {
  if (!req.user) throw new HttpError(401, 'ログインしてください');
  return req.user;
}

export function setSessionCookie(reply: FastifyReply, token: string) {
  reply.setCookie(COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', maxAge: HOURS * 3600 });
}
