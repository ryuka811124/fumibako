// Outgoing mail. Locally it goes to Mailpit (SMTP 127.0.0.1:1036), which keeps every
// message in a web inbox and delivers nothing to the outside world.
import nodemailer from 'nodemailer';
import { config } from '../config.js';

type Transport = ReturnType<typeof nodemailer.createTransport>;
let transport: Transport | null = null;
const smtp = (): Transport =>
  (transport ??= nodemailer.createTransport({ host: config.smtpHost, port: config.smtpPort, secure: false, ignoreTLS: true, connectionTimeout: 3000 }));

export const FROM = '文箱 文書・契約管理 <noreply@fumibako.example>';

export interface Mail {
  to: string;
  cc?: string[];
  subject: string;
  text: string;
  html?: string;
}

/** Sends one message; never throws. */
export async function sendMail(m: Mail): Promise<'送信済' | '失敗' | 'なし'> {
  if (config.mailMode === 'off') return 'なし';
  try {
    await smtp().sendMail({ from: FROM, ...m });
    return '送信済';
  } catch (e) {
    console.warn('メール送信に失敗しました:', (e as Error).message);
    return '失敗';
  }
}

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** A plain HTML body: heading, paragraphs, an optional table and a button link. */
export function mailHtml(title: string, paragraphs: string[], table?: { head: string[]; rows: string[][] }, link?: { href: string; label: string }): string {
  const p = paragraphs.map((t) => `<p style="margin:0 0 12px">${escapeHtml(t)}</p>`).join('');
  const tbl = table
    ? `<table style="border-collapse:collapse;margin:8px 0 16px;font-size:14px"><thead><tr>${table.head
        .map((h) => `<th style="text-align:left;padding:6px 10px;border-bottom:2px solid #c9d6d3">${escapeHtml(h)}</th>`)
        .join('')}</tr></thead><tbody>${table.rows
        .map((r) => `<tr>${r.map((c) => `<td style="padding:6px 10px;border-bottom:1px solid #e4e9e7">${escapeHtml(c)}</td>`).join('')}</tr>`)
        .join('')}</tbody></table>`
    : '';
  const a = link
    ? `<p><a href="${escapeHtml(link.href)}" style="display:inline-block;background:#1b5e5a;color:#fff;padding:8px 16px;border-radius:6px;text-decoration:none">${escapeHtml(link.label)}</a></p>`
    : '';
  return `<div style="font-family:'Noto Sans JP',sans-serif;color:#1f2328;max-width:640px"><h2 style="font-size:18px;margin:0 0 14px;color:#1b5e5a">${escapeHtml(title)}</h2>${p}${tbl}${a}<p style="color:#7b8480;font-size:12px;margin-top:20px">このメールは 文箱（文書・契約管理）から自動送信されています。</p></div>`;
}
