/** JSON client for /api. Errors carry the server's Japanese message. */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}

let onUnauthorized: () => void = () => {};
export function setUnauthorizedHandler(f: () => void) {
  onUnauthorized = f;
}

type Query = Record<string, string | number | boolean | undefined | null>;

export function qs(query: Query = {}): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '' && v !== false) q.set(k, String(v));
  return q.size ? `?${q}` : '';
}

async function handle<T>(res: Response, path: string): Promise<T> {
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    if (res.status === 401 && path !== '/login') onUnauthorized();
    const msg = body && typeof body === 'object' && 'error' in body ? String((body as { error: unknown }).error) : 'サーバーとの通信に失敗しました';
    throw new ApiError(res.status, msg);
  }
  return body as T;
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; query?: Query } = {}): Promise<T> {
  const res = await fetch(`/api${path}${qs(init.query)}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    credentials: 'same-origin',
    headers: init.body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body)
  });
  return handle<T>(res, path);
}

/** A file plus JSON fields, as multipart (the file goes last, after the fields). */
export async function upload<T>(path: string, file: File, fields: Record<string, unknown> = {}): Promise<T> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, typeof v === 'string' ? v : JSON.stringify(v));
  form.append('file', file, file.name);
  const res = await fetch(`/api${path}`, { method: 'POST', credentials: 'same-origin', body: form });
  return handle<T>(res, path);
}
