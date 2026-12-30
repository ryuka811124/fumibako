/** A calendar day, YYYY-MM-DD. */
export type Day = string;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ms = (d: Day) => Date.parse(`${d}T00:00:00Z`);
const fromMs = (n: number): Day => new Date(n).toISOString().slice(0, 10);

export const isDay = (s: unknown): s is Day => typeof s === 'string' && DAY.test(s) && fromMs(ms(s)) === s;

/** The day in Japan for a moment. */
export function dayOf(moment: Date = new Date()): Day {
  return moment.toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
}

export function addDays(d: Day, n: number): Day {
  return fromMs(ms(d) + n * 86_400_000);
}

/** Days from a to b (b − a). */
export function diffDays(a: Day, b: Day): number {
  return Math.round((ms(b) - ms(a)) / 86_400_000);
}

/** Calendar months later; the 31st becomes the last day of a shorter month. */
export function addMonths(d: Day, n: number): Day {
  const [y, m, day] = d.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

export const addYears = (d: Day, n: number): Day => addMonths(d, n * 12);

export function jaDate(d: Day | null | undefined): string {
  return d ? d.replaceAll('-', '/') : '—';
}
