import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { HttpError } from '../services/access.js';
import type { Upload } from '../services/documents.js';

/** Validates input with a zod schema; the message names the field that failed. */
export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const r = schema.safeParse(value);
  if (!r.success) {
    const issue = r.error.issues[0];
    throw new HttpError(400, `入力が正しくありません（${issue.path.join('.') || '値'}：${issue.message}）`);
  }
  return r.data;
}

export const id = (v: unknown) => parse(z.coerce.number().int().positive(), v);

/** A multipart form: its text fields and at most one file. */
export async function readForm(req: FastifyRequest): Promise<{ fields: Record<string, string>; file: Upload | null }> {
  if (!req.isMultipart()) throw new HttpError(400, 'ファイルを添付してください');
  const fields: Record<string, string> = {};
  let file: Upload | null = null;
  for await (const part of req.parts()) {
    if (part.type === 'file') {
      if (file) throw new HttpError(400, 'ファイルは1つずつ登録してください');
      const bytes = await part.toBuffer();
      file = { fileName: part.filename.normalize('NFC'), bytes };
    } else fields[part.fieldname] = String(part.value);
  }
  return { fields, file };
}

export function json(fields: Record<string, string>, key: string): unknown {
  try {
    return JSON.parse(fields[key] ?? '{}');
  } catch {
    throw new HttpError(400, `${key} が JSON ではありません`);
  }
}

export const asciiName = (name: string) => name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');

export function disposition(kind: 'inline' | 'attachment', name: string) {
  return `${kind}; filename="${asciiName(name)}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
