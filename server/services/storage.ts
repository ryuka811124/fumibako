import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import { db } from '../db/db.js';

/**
 * Files are stored once, by the SHA-256 of their bytes: a version that does not change the file
 * costs nothing, and the hash recorded with each version proves the bytes were not altered.
 */
const blobPath = (sha: string) => path.join(config.varDir, 'blobs', sha.slice(0, 2), sha.slice(2));

export const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export async function putBlob(bytes: Uint8Array, mime: string): Promise<string> {
  const sha = sha256(bytes);
  const file = blobPath(sha);
  try {
    await stat(file);
  } catch {
    await mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, bytes);
    await rename(tmp, file);
  }
  await db.insertInto('blobs').values({ sha256: sha, size: bytes.byteLength, mime }).onConflict((oc) => oc.column('sha256').doNothing()).execute();
  return sha;
}

export async function readBlob(sha: string): Promise<Buffer> {
  if (!/^[0-9a-f]{64}$/.test(sha)) throw new Error('bad blob id');
  return readFile(blobPath(sha));
}

/** Re-hashes a stored file; false means the bytes on disk no longer match their record. */
export async function verifyBlob(sha: string): Promise<boolean> {
  try {
    return sha256(await readBlob(sha)) === sha;
  } catch {
    return false;
  }
}

const EXT: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg'
};

/** The type is decided from the name (and checked against the first bytes), never taken from the browser. */
export function mimeOf(fileName: string, head: Uint8Array): string | null {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  const mime = EXT[ext];
  if (!mime) return null;
  const starts = (sig: number[]) => sig.every((b, i) => head[i] === b);
  if (ext === 'pdf' && !starts([0x25, 0x50, 0x44, 0x46])) return null; // %PDF
  if ((ext === 'docx' || ext === 'xlsx') && !starts([0x50, 0x4b, 0x03, 0x04])) return null; // zip
  if (ext === 'png' && !starts([0x89, 0x50, 0x4e, 0x47])) return null;
  if ((ext === 'jpg' || ext === 'jpeg') && !starts([0xff, 0xd8, 0xff])) return null;
  return mime;
}
