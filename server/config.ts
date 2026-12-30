import path from 'node:path';

const env = process.env;
const root = path.resolve(import.meta.dirname, '..', ...(import.meta.dirname.includes(`${path.sep}dist${path.sep}`) ? ['..', '..'] : []));

export const config = {
  root,
  port: Number(env.PORT ?? 8011),
  host: env.HOST ?? '127.0.0.1',
  /** Public address, used in mail links. */
  origin: env.ORIGIN ?? `http://127.0.0.1:${env.PORT ?? 8011}`,
  databaseUrl: env.DATABASE_URL ?? 'postgres://fumibako@localhost:5439/fumibako',
  meiliUrl: env.MEILI_URL ?? 'http://127.0.0.1:7711',
  meiliKey: env.MEILI_MASTER_KEY ?? 'fumibako-local-master-key-0001',
  /** Index name; tests use their own. */
  meiliIndex: env.MEILI_INDEX ?? 'fumibako_documents',
  smtpHost: env.SMTP_HOST ?? '127.0.0.1',
  smtpPort: Number(env.SMTP_PORT ?? 1036),
  /** 'off' sends no mail; notifications inside the app still work (tests). */
  mailMode: env.MAIL_MODE ?? 'smtp',
  varDir: path.resolve(root, env.FUMIBAKO_VAR_DIR ?? 'var'),
  /** '0' turns off the daily scheduler (tests, recordings). */
  scheduler: env.FUMIBAKO_SCHEDULER !== '0',
  /** Fixes "today" (YYYY-MM-DD) for demos and tests. */
  today: env.FUMIBAKO_TODAY ?? null,
  maxUploadBytes: 25 * 1024 * 1024
};
