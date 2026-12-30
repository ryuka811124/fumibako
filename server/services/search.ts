import { Meilisearch, type MultiSearchQuery, type SearchParams } from 'meilisearch';
import { readers } from '../../shared/acl.js';
import { FIELD_ATTRIBUTES, emptyFilters, mergeFilters, parseQuery, toEngineFilter, type Field, type Filters } from '../../shared/searchQuery.js';
import { label } from '../../shared/versions.js';
import { config } from '../config.js';
import { db } from '../db/db.js';
import { approverIds, grantsOf, principals, type SessionUser } from './access.js';

export const meili = new Meilisearch({ host: config.meiliUrl, apiKey: config.meiliKey });
const index = () => meili.index<IndexedDoc>(config.meiliIndex);

export interface IndexedDoc {
  id: number;
  title: string;
  description: string;
  content: string;
  file_name: string;
  version: string;
  department: string;
  partner: string | null;
  type: string;
  type_code: string;
  status: string;
  confidentiality: string;
  library: string;
  contract_number: string | null;
  contract_status: string | null;
  tags: string[];
  year: number;
  updated_ts: number;
  end_ts: number | null;
  /** Principals allowed to read; every search filters on them. */
  readers: string[];
}

/** Highlight markers that cannot appear in document text; the browser turns them into <mark>. */
export const HL_START = '\u0002';
export const HL_END = '\u0003';

export const FACETS = ['department', 'partner', 'type', 'status', 'year', 'confidentiality'] as const;
type Facet = (typeof FACETS)[number];
const FACET_FILTER: Record<Facet, keyof Filters> = { department: 'departments', partner: 'partners', type: 'types', status: 'statuses', year: 'years', confidentiality: 'confidentiality' };

const SEARCHABLE = ['title', 'contract_number', 'partner', 'type', 'department', 'tags', 'description', 'file_name', 'content'];

export async function ensureIndex(): Promise<void> {
  const task = await meili.createIndex(config.meiliIndex, { primaryKey: 'id' }).waitTask().catch(() => null);
  void task;
  await index()
    .updateSettings({
      searchableAttributes: SEARCHABLE,
      filterableAttributes: [...FACETS, 'readers', 'end_ts', 'library', 'type_code', 'contract_status'],
      sortableAttributes: ['updated_ts', 'end_ts', 'title'],
      displayedAttributes: ['*'],
      localizedAttributes: [{ attributePatterns: ['*'], locales: ['jpn'] }],
      faceting: { maxValuesPerFacet: 100, sortFacetValuesBy: { '*': 'count' } },
      pagination: { maxTotalHits: 5000 },
      rankingRules: ['words', 'typo', 'proximity', 'attribute', 'sort', 'exactness']
    })
    .waitTask({ timeout: 60_000 });
}

const stamp = (d: string | Date) => Math.floor(new Date(typeof d === 'string' && d.length === 10 ? `${d}T00:00:00Z` : d).getTime() / 1000);

/** The index entry for a document's current version, with its readers. */
export async function indexEntry(documentId: number): Promise<IndexedDoc | null> {
  const r = await db
    .selectFrom('documents as d')
    .innerJoin('departments as dep', 'dep.id', 'd.department_id')
    .innerJoin('document_types as t', 't.id', 'd.type_id')
    .innerJoin('libraries as l', 'l.id', 'd.library_id')
    .leftJoin('partners as p', 'p.id', 'd.partner_id')
    .leftJoin('contracts as c', 'c.id', 'd.contract_id')
    .leftJoin('versions as v', 'v.id', 'd.current_version_id')
    .select([
      'd.id', 'd.title', 'd.description', 'd.status', 'd.confidentiality', 'd.tags', 'd.library_id', 'd.permission_mode', 'd.updated_at', 'd.created_at', 'd.deleted_at',
      'dep.name as department', 't.name as type', 't.code as type_code', 'l.name as library', 'p.name as partner',
      'c.number as contract_number', 'c.status as contract_status', 'c.start_date', 'c.end_date',
      'v.major', 'v.minor', 'v.text_content', 'v.file_name'
    ])
    .where('d.id', '=', documentId)
    .executeTakeFirst();
  if (!r || r.deleted_at) return null;
  const grants = await grantsOf({ id: r.id, library_id: r.library_id, permission_mode: r.permission_mode });
  const year = Number((r.start_date ?? new Date(r.created_at).toISOString()).slice(0, 4));
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    content: (r.text_content ?? '').slice(0, 200_000),
    file_name: r.file_name ?? '',
    version: r.major === null || r.minor === null ? '' : label({ major: r.major, minor: r.minor }),
    department: r.department,
    partner: r.partner,
    type: r.type,
    type_code: r.type_code,
    status: r.status,
    confidentiality: r.confidentiality,
    library: r.library,
    contract_number: r.contract_number,
    contract_status: r.contract_status,
    tags: r.tags,
    year,
    updated_ts: stamp(r.updated_at),
    end_ts: r.end_date ? stamp(r.end_date) : null,
    readers: [...readers(grants), ...(await approverIds(r.id)).map((id) => `user:${id}`)]
  };
}

/** Re-indexes documents (or removes them when deleted); returns the engine task id. */
export async function reindex(ids: number[], wait = false): Promise<void> {
  if (ids.length === 0) return;
  const entries: IndexedDoc[] = [];
  const gone: number[] = [];
  for (const id of ids) {
    const e = await indexEntry(id);
    if (e) entries.push(e);
    else gone.push(id);
  }
  const tasks = [];
  if (entries.length) tasks.push(await index().addDocuments(entries));
  if (gone.length) tasks.push(await index().deleteDocuments(gone));
  if (wait) for (const t of tasks) await meili.tasks.waitForTask(t.taskUid, { timeout: 120_000 });
}

export async function reindexAll(): Promise<number> {
  await ensureIndex();
  await index().deleteAllDocuments().waitTask({ timeout: 60_000 });
  const ids = (await db.selectFrom('documents').select('id').where('deleted_at', 'is', null).execute()).map((r) => r.id);
  for (let i = 0; i < ids.length; i += 200) await reindex(ids.slice(i, i + 200));
  // wait for the last batch
  const last = await meili.tasks.getTasks({ indexUids: [config.meiliIndex], limit: 1 });
  if (last.results[0]) await meili.tasks.waitForTask(last.results[0].uid, { timeout: 300_000 });
  return ids.length;
}

export interface SearchRequest {
  q: string;
  field?: Field;
  filters?: Partial<Filters>;
  sort?: 'relevance' | 'updated' | 'end';
  page?: number;
  perPage?: number;
}

export interface SearchHit {
  id: number;
  title: string;
  snippet: string;
  titleHl: string;
  partnerHl: string | null;
  department: string;
  partner: string | null;
  type: string;
  status: string;
  confidentiality: string;
  contract_number: string | null;
  version: string;
  file_name: string;
  updated_ts: number;
  end_ts: number | null;
  matchedIn: string[];
}

/**
 * Prefix values are typed by people, so "相手:青葉" means every partner whose name contains 青葉,
 * and "種別:NDA" the type with that code. Facet checkboxes send exact names and skip this.
 * Returns the values that matched nothing (shown to the user).
 */
async function resolvePrefixes(f: Filters): Promise<string[]> {
  const unmatched: string[] = [];
  const norm = (s: string) => s.normalize('NFKC').toLowerCase();
  const resolve = (values: string[], names: { name: string; code?: string }[]) =>
    values.flatMap((v) => {
      const exact = names.filter((n) => n.name === v || (n.code && norm(n.code) === norm(v)));
      const found = exact.length ? exact : names.filter((n) => norm(n.name).includes(norm(v)));
      if (!found.length) unmatched.push(v);
      return found.length ? found.map((n) => n.name) : [v];
    });
  if (f.partners.length) f.partners = resolve(f.partners, await db.selectFrom('partners').select('name').execute());
  if (f.types.length) f.types = resolve(f.types, await db.selectFrom('document_types').select(['name', 'code']).execute());
  if (f.departments.length) f.departments = resolve(f.departments, await db.selectFrom('departments').select(['name', 'code']).execute());
  return unmatched;
}

/**
 * One search. The words and prefixes of the query and the facet choices become engine filters,
 * always restricted to what the user may read. Facet counts are "disjunctive": a facet with a
 * choice is counted without its own filter, so its other values stay visible with real counts.
 */
export async function search(u: SessionUser, req: SearchRequest) {
  const parsed = parseQuery(req.q ?? '');
  const unmatched = await resolvePrefixes(parsed.filters);
  const filters = mergeFilters(parsed.filters, req.filters ?? {});
  const field: Field = parsed.field ?? req.field ?? 'all';
  const mine = principals(u);
  const scope = mine;
  const perPage = Math.min(Math.max(req.perPage ?? 20, 1), 50);
  const page = Math.max(req.page ?? 1, 1);
  // with no words there is no relevance to rank by: newest first
  const sort = req.sort === 'end' ? ['end_ts:asc'] : req.sort === 'updated' || !parsed.text.trim() ? ['updated_ts:desc'] : undefined;

  const base: SearchParams = {
    q: parsed.text,
    attributesToSearchOn: FIELD_ATTRIBUTES[field] ?? undefined,
    // every word must match (a document search, not a "best effort" one)
    matchingStrategy: 'all',
    locales: ['jpn']
  };
  const main: MultiSearchQuery = {
    indexUid: config.meiliIndex,
    ...base,
    filter: toEngineFilter(filters, scope),
    facets: [...FACETS],
    page,
    hitsPerPage: perPage,
    sort,
    attributesToRetrieve: ['id', 'title', 'department', 'partner', 'type', 'status', 'confidentiality', 'contract_number', 'version', 'file_name', 'updated_ts', 'end_ts'],
    attributesToHighlight: ['title', 'partner', 'content', 'contract_number'],
    attributesToCrop: ['content'],
    cropLength: 48,
    cropMarker: '…',
    highlightPreTag: HL_START,
    highlightPostTag: HL_END,
    showMatchesPosition: true
  };
  const own = FACETS.filter((f) => {
    const v = filters[FACET_FILTER[f]];
    return Array.isArray(v) && v.length > 0;
  });
  const extra: MultiSearchQuery[] = own.map((f) => ({
    indexUid: config.meiliIndex,
    ...base,
    filter: toEngineFilter({ ...filters, [FACET_FILTER[f]]: emptyFilters()[FACET_FILTER[f]] }, scope),
    facets: [f],
    limit: 0
  }));
  const { results } = await meili.multiSearch({ queries: [main, ...extra] });
  const [res, ...rest] = results;
  const facets: Record<string, Record<string, number>> = { ...(res.facetDistribution ?? {}) };
  own.forEach((f, i) => {
    facets[f] = rest[i].facetDistribution?.[f] ?? {};
  });

  const hits: SearchHit[] = res.hits.map((h) => {
    const d = h as unknown as IndexedDoc & { _formatted?: Partial<Record<string, string>>; _matchesPosition?: Record<string, unknown> };
    const f = d._formatted ?? {};
    const matchedIn = Object.keys(d._matchesPosition ?? {})
      .map((k) => k.split('.')[0])
      .filter((k) => (FIELD_ATTRIBUTES[field] ?? SEARCHABLE).includes(k));
    return {
      id: d.id,
      title: d.title,
      titleHl: f.title ?? d.title,
      partnerHl: f.partner ?? d.partner,
      snippet: matchedIn.includes('content') || !parsed.text ? (f.content ?? '') : '',
      department: d.department,
      partner: d.partner,
      type: d.type,
      status: d.status,
      confidentiality: d.confidentiality,
      contract_number: d.contract_number,
      version: d.version,
      file_name: d.file_name,
      updated_ts: d.updated_ts,
      end_ts: d.end_ts,
      matchedIn: [...new Set(matchedIn)]
    };
  });
  return {
    query: { text: parsed.text, field, filters, fromQuery: parsed.filters, ignored: parsed.ignored, unmatched },
    hits,
    total: res.totalHits ?? res.estimatedTotalHits ?? hits.length,
    page,
    perPage,
    pages: res.totalPages ?? 1,
    facets,
    ms: res.processingTimeMs
  };
}
