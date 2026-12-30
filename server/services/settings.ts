import { db } from '../db/db.js';

export interface Settings {
  /** Days before the end date (fixed-term contracts). */
  endThresholds: number[];
  /** Days before the last day to give notice (auto-renewing contracts). */
  noticeThresholds: number[];
  /** Daily run time of the expiry flow, Japan time. */
  dailyAt: string;
  /** Contract amount from which the executive approves. */
  approvalAmountThreshold: number;
  executiveApproverId: number | null;
  legalApproverId: number | null;
  ownCompany: string;
}

export const DEFAULTS: Settings = {
  endThresholds: [90, 60, 30, 7],
  noticeThresholds: [30, 14, 7],
  dailyAt: '08:00',
  approvalAmountThreshold: 10_000_000,
  executiveApproverId: null,
  legalApproverId: null,
  ownCompany: 'サンプル商事株式会社'
};

export async function getSettings(): Promise<Settings> {
  const rows = await db.selectFrom('settings').selectAll().execute();
  const out: Record<string, unknown> = { ...DEFAULTS };
  for (const r of rows) out[r.key] = r.value;
  return out as unknown as Settings;
}

export async function setSetting<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void> {
  await db
    .insertInto('settings')
    .values({ key, value: JSON.stringify(value) })
    .onConflict((oc) => oc.column('key').doUpdateSet({ value: JSON.stringify(value) }))
    .execute();
}

/** Thresholds as typed in the settings form: whole days 1–365, at most 6, largest first. */
export function parseThresholds(raw: string): number[] | null {
  const parts = raw.split(/[,、\s]+/).filter(Boolean);
  if (parts.length === 0 || parts.length > 6) return null;
  const nums = parts.map(Number);
  if (nums.some((n) => !Number.isInteger(n) || n < 1 || n > 365)) return null;
  return [...new Set(nums)].sort((a, b) => b - a);
}
