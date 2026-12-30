import type { Kysely } from 'kysely';
import { config } from '../config.js';
import { db } from '../db/db.js';
import type { DB } from '../db/types.js';
import { mailHtml, sendMail } from './mail.js';

/** An in-app notification, plus the same message by mail. */
export async function notify(
  userId: number,
  n: { title: string; body: string; link: string; table?: { head: string[]; rows: string[][] }; mail?: boolean },
  tx: Kysely<DB> = db
): Promise<'送信済' | '失敗' | 'なし'> {
  await tx.insertInto('notifications').values({ user_id: userId, title: n.title, body: n.body, link: n.link }).execute();
  if (n.mail === false) return 'なし';
  const u = await tx.selectFrom('users').select(['email', 'name']).where('id', '=', userId).executeTakeFirstOrThrow();
  const href = `${config.origin}${n.link}`;
  return sendMail({
    to: u.email,
    subject: `【文箱】${n.title}`,
    text: `${u.name} さん\n\n${n.body}\n\n${href}`,
    html: mailHtml(n.title, [`${u.name} さん`, ...n.body.split('\n')], n.table, { href, label: '文箱で開く' })
  });
}
