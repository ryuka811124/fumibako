import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../server/app';
import { config } from '../../server/config';

let app: FastifyInstance | null = null;
export async function server() {
  app ??= await buildApp();
  return app;
}

export interface Client {
  get: (url: string) => Promise<{ status: number; body: any; text: string; headers: Record<string, unknown> }>;
  post: (url: string, body?: unknown) => Promise<{ status: number; body: any }>;
  put: (url: string, body?: unknown) => Promise<{ status: number; body: any }>;
  patch: (url: string, body?: unknown) => Promise<{ status: number; body: any }>;
  upload: (url: string, fields: Record<string, unknown>, file: { name: string; bytes: Buffer }) => Promise<{ status: number; body: any }>;
}

const parse = (t: string) => {
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
};

/** Signs in as a demo user and returns a client that sends that session (and this site's Origin). */
export async function as(account: string): Promise<Client> {
  const a = await server();
  const login = await a.inject({ method: 'POST', url: '/api/login', headers: { origin: config.origin }, payload: { email: `${account}@fumibako.example`, password: 'fumibako-demo' } });
  if (login.statusCode !== 200) throw new Error(`login ${account}: ${login.statusCode} ${login.body}`);
  const cookie = String(login.headers['set-cookie']).split(';')[0];
  const headers = { cookie, origin: config.origin };
  const send = async (method: 'POST' | 'PUT' | 'PATCH', url: string, body?: unknown) => {
    const r = await a.inject({ method, url, headers, payload: (body ?? {}) as object });
    return { status: r.statusCode, body: parse(r.body) };
  };
  return {
    get: async (url) => {
      const r = await a.inject({ method: 'GET', url, headers });
      return { status: r.statusCode, body: parse(r.body), text: r.body, headers: r.headers };
    },
    post: (url, body) => send('POST', url, body),
    put: (url, body) => send('PUT', url, body),
    patch: (url, body) => send('PATCH', url, body),
    upload: async (url, fields, file) => {
      const boundary = '----fumibako-test-boundary';
      const parts: Buffer[] = [];
      for (const [k, v] of Object.entries(fields))
        parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${typeof v === 'string' ? v : JSON.stringify(v)}\r\n`));
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: application/octet-stream\r\n\r\n`, 'utf8'));
      parts.push(file.bytes, Buffer.from(`\r\n--${boundary}--\r\n`));
      const r = await a.inject({ method: 'POST', url, headers: { ...headers, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: Buffer.concat(parts) });
      return { status: r.statusCode, body: parse(r.body) };
    }
  };
}
