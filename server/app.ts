import { existsSync } from 'node:fs';
import path from 'node:path';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import staticFiles from '@fastify/static';
import Fastify from 'fastify';
import { COOKIE, sessionUser } from './auth.js';
import { config } from './config.js';
import { adminRoutes } from './routes/admin.js';
import { contractRoutes } from './routes/contracts.js';
import { documentRoutes } from './routes/documents.js';
import { sql } from 'kysely';
import { db } from './db/db.js';
import { HttpError } from './services/access.js';

export async function buildApp() {
  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 });
  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: config.maxUploadBytes, files: 1, fields: 20 } });

  app.decorateRequest('user', null);
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return;
    // state-changing requests must come from this site's own pages
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin;
      if (origin && origin !== config.origin && new URL(origin).host !== req.headers.host) return reply.code(403).send({ error: '別のサイトからの操作は受け付けません' });
    }
    req.user = await sessionUser(req.cookies[COOKIE]);
  });
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Frame-Options', 'SAMEORIGIN');
    reply.header('Referrer-Policy', 'same-origin');
    return payload;
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message });
    const e = err as { statusCode?: number; code?: string; message: string };
    if (e.code === 'FST_REQ_FILE_TOO_LARGE') return reply.code(413).send({ error: 'ファイルは 25MB までです' });
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: e.message });
    console.error(err);
    return reply.code(500).send({ error: 'サーバーでエラーが起きました' });
  });

  // for process supervisors and the end-to-end tests: up, and the database answers
  app.get('/api/health', async () => {
    await sql`select 1`.execute(db);
    return { ok: true };
  });

  await app.register(documentRoutes);
  await app.register(contractRoutes);
  await app.register(adminRoutes);

  const web = path.join(config.root, 'dist', 'web');
  if (existsSync(web)) {
    await app.register(staticFiles, { root: web, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: '見つかりません' });
      return reply.sendFile('index.html');
    });
  }
  return app;
}
