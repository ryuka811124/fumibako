import { isDay, type Day } from './dates.js';

/**
 * The search box understands plain words plus a few prefixes, so one line can say
 *   秘密保持 相手:青葉物流 種別:NDA 部署:営業部 年:2026 満了<2027-03-31 "損害賠償" -草案
 * Words, "phrases" and -exclusions go to the full-text engine; prefixes become filters.
 * The panel's facet checkboxes produce the same filters, so both ways combine.
 */
export type Field = 'all' | 'title' | 'content';

export interface Filters {
  departments: string[];
  partners: string[];
  types: string[];
  statuses: string[];
  years: number[];
  confidentiality: string[];
  endBefore: Day | null;
  endAfter: Day | null;
}

export interface ParsedQuery {
  text: string;
  field: Field | null;
  filters: Filters;
  /** Prefixes it could not use, shown back to the user rather than dropped silently. */
  ignored: string[];
}

export const emptyFilters = (): Filters => ({ departments: [], partners: [], types: [], statuses: [], years: [], confidentiality: [], endBefore: null, endAfter: null });

type ListKey = 'departments' | 'partners' | 'types' | 'statuses' | 'confidentiality';
const LIST_KEYS: Record<string, ListKey> = {
  部署: 'departments', dept: 'departments',
  相手: 'partners', 取引先: 'partners', partner: 'partners',
  種別: 'types', 文書種別: 'types', type: 'types',
  状態: 'statuses', status: 'statuses',
  区分: 'confidentiality', 機密区分: 'confidentiality'
};
const FIELD_KEYS: Record<string, Field> = { タイトル: 'title', title: 'title', 本文: 'content', content: 'content' };

/** Splits on spaces (ASCII or full-width) but keeps "quoted parts" together, also after a prefix. */
export function tokenize(input: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (const ch of input.replace(/[“”]/g, '"')) {
    if (ch === '"') {
      quoted = !quoted;
      cur += ch;
    } else if (!quoted && /\s/.test(ch)) {
      if (cur) out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

const unquote = (s: string) => (s.length >= 2 && s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1) : s);

export function parseQuery(input: string): ParsedQuery {
  const filters = emptyFilters();
  const words: string[] = [];
  const ignored: string[] = [];
  let field: Field | null = null;
  for (const token of tokenize(input.trim())) {
    // 満了<2027-03-31 / 満了>2026-12-31 (also with / as the separator)
    const range = /^(満了|end)([<>])(.+)$/.exec(token);
    if (range) {
      const day = range[3].replaceAll('/', '-');
      if (!isDay(day)) ignored.push(token);
      else if (range[2] === '<') filters.endBefore = day;
      else filters.endAfter = day;
      continue;
    }
    const m = /^([^:：\s"]+)[:：](.+)$/.exec(token);
    if (!m) {
      words.push(token);
      continue;
    }
    const [, key, raw] = m;
    const value = unquote(raw).trim();
    if (key in LIST_KEYS && value) filters[LIST_KEYS[key]].push(value);
    else if ((key === '年' || key === 'year') && /^\d{4}$/.test(value)) filters.years.push(Number(value));
    else if (key in FIELD_KEYS) {
      field = FIELD_KEYS[key];
      words.push(raw);
    } else if (/^https?$/i.test(key)) words.push(token);
    else ignored.push(token);
  }
  return { text: words.join(' '), field, filters, ignored };
}

export function mergeFilters(a: Filters, b: Partial<Filters>): Filters {
  const uniq = <T>(xs: T[]) => [...new Set(xs)];
  return {
    departments: uniq([...a.departments, ...(b.departments ?? [])]),
    partners: uniq([...a.partners, ...(b.partners ?? [])]),
    types: uniq([...a.types, ...(b.types ?? [])]),
    statuses: uniq([...a.statuses, ...(b.statuses ?? [])]),
    years: uniq([...a.years, ...(b.years ?? [])]),
    confidentiality: uniq([...a.confidentiality, ...(b.confidentiality ?? [])]),
    endBefore: b.endBefore ?? a.endBefore,
    endAfter: b.endAfter ?? a.endAfter
  };
}

/** A value inside a Meilisearch filter string. */
export const quote = (v: string) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

const dayStamp = (d: Day) => Date.parse(`${d}T00:00:00Z`) / 1000;

/**
 * Filters for the engine. Values of one facet are OR-ed, facets are AND-ed, and the reader filter
 * is always added last: what a user may not open never leaves the engine.
 */
export function toEngineFilter(f: Filters, principals: string[]): (string | string[])[] {
  const any = (attr: string, values: (string | number)[]) =>
    values.length ? [values.map((v) => `${attr} = ${typeof v === 'number' ? v : quote(v)}`)] : [];
  if (principals.length === 0) throw new Error('a search needs the reader principals');
  return [
    ...any('department', f.departments),
    ...any('partner', f.partners),
    ...any('type', f.types),
    ...any('status', f.statuses),
    ...any('year', f.years),
    ...any('confidentiality', f.confidentiality),
    ...(f.endBefore ? [`end_ts <= ${dayStamp(f.endBefore)}`] : []),
    ...(f.endAfter ? [`end_ts >= ${dayStamp(f.endAfter)}`] : []),
    `readers IN [${principals.map(quote).join(', ')}]`
  ];
}

export const FIELD_ATTRIBUTES: Record<Field, string[] | null> = {
  all: null,
  title: ['title', 'contract_number'],
  content: ['content']
};
