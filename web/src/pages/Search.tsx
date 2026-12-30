import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CircleAlert, FileText, HelpCircle, Lock, Search as SearchIcon, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { dateTime } from '../../../shared/format';
import { api } from '../api';
import { Card, DocStatusBadge, Empty, ErrorBox, Highlighted, Loading, PageHead, Pager } from '../components/ui';
import type { DocStatus } from '../types';

interface Hit {
  id: number;
  title: string;
  titleHl: string;
  partnerHl: string | null;
  snippet: string;
  department: string;
  partner: string | null;
  type: string;
  status: DocStatus;
  confidentiality: string;
  contract_number: string | null;
  version: string;
  file_name: string;
  updated_ts: number;
  end_ts: number | null;
  matchedIn: string[];
}

interface Result {
  query: { text: string; field: string; ignored: string[]; unmatched: string[]; filters: Record<string, unknown>; fromQuery: QueryFilters };
  hits: Hit[];
  total: number;
  page: number;
  pages: number;
  facets: Record<string, Record<string, number>>;
  ms: number;
}

// facet → URL key and filter field
const FACETS = [
  { facet: 'department', key: 'd', filter: 'departments', label: '部署' },
  { facet: 'partner', key: 'p', filter: 'partners', label: '取引先' },
  { facet: 'type', key: 't', filter: 'types', label: '文書種別' },
  { facet: 'status', key: 's', filter: 'statuses', label: '状態' },
  { facet: 'year', key: 'y', filter: 'years', label: '年' },
  { facet: 'confidentiality', key: 'c', filter: 'confidentiality', label: '機密区分' }
] as const;

const FIELD_LABEL: Record<string, string> = { title: 'タイトル', contract_number: '契約番号', partner: '取引先', type: '種別', department: '部署', tags: 'タグ', description: '説明', file_name: 'ファイル名', content: '本文' };

const EXAMPLES = [
  ['相手:青葉 損害賠償', '取引先の名前の一部と本文の語'],
  ['部署:営業部 種別:秘密保持契約', '部署と文書種別で絞り込み'],
  ['"自動的に更新" 年:2025', '語句をそのまま（引用符）と年'],
  ['タイトル:保守', 'タイトルだけを検索'],
  ['満了<2027-03-31 状態:承認済', '満了日の範囲と状態']
];

export function SearchPage() {
  const [sp, setSp] = useSearchParams();
  const q = sp.get('q') ?? '';
  const [text, setText] = useState(q);
  const [help, setHelp] = useState(false);
  useEffect(() => setText(q), [q]);
  const field = (sp.get('field') ?? 'all') as 'all' | 'title' | 'content';
  const sort = (sp.get('sort') ?? 'relevance') as 'relevance' | 'updated' | 'end';
  const page = Number(sp.get('page') ?? 1);
  const filters = Object.fromEntries(FACETS.map((f) => [f.filter, f.facet === 'year' ? sp.getAll(f.key).map(Number) : sp.getAll(f.key)]));
  const endBefore = sp.get('eb') || null;
  const endAfter = sp.get('ea') || null;
  const body = { q, field, sort, page, perPage: 20, filters: { ...filters, endBefore, endAfter } };
  const r = useQuery({ queryKey: ['search', body], queryFn: () => api<Result>('/search', { body }), placeholderData: keepPreviousData });

  const update = (f: (n: URLSearchParams) => void) => {
    const n = new URLSearchParams(sp);
    f(n);
    n.delete('page');
    setSp(n);
  };
  const toggle = (key: string, value: string) =>
    update((n) => {
      const cur = n.getAll(key);
      n.delete(key);
      for (const v of cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value]) n.append(key, v);
    });
  // the query runs as you type, after a short pause
  useEffect(() => {
    if (text === q) return;
    const t = setTimeout(() => update((n) => (text ? n.set('q', text) : n.delete('q'))), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const chips: { key: string; value: string; label: string }[] = FACETS.flatMap((f) => sp.getAll(f.key).map((v) => ({ key: f.key, value: v, label: `${f.label}：${v}` })));
  if (endBefore) chips.push({ key: 'eb', value: endBefore, label: `満了日 ${endBefore} 以前` });
  if (endAfter) chips.push({ key: 'ea', value: endAfter, label: `満了日 ${endAfter} 以降` });
  const res = r.data;
  return (
    <>
      <PageHead title="文書検索" sub="タイトル・部署・取引先・文書種別・本文をまとめて検索します。閲覧権限のある文書だけが結果に出ます。" />
      <div className="search-box">
        <form
          className="search-input"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            update((n) => (text ? n.set('q', text) : n.delete('q')));
          }}
        >
          <SearchIcon size={20} />
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="例：相手:青葉 損害賠償" aria-label="検索語" autoFocus />
          {text ? (
            <button type="button" className="icon-btn" aria-label="検索語を消す" onClick={() => (setText(''), update((n) => n.delete('q')))}>
              <X size={17} />
            </button>
          ) : null}
          <button type="button" className="icon-btn" aria-label="検索の書き方" aria-expanded={help} onClick={() => setHelp((h) => !h)}>
            <HelpCircle size={18} />
          </button>
        </form>
        <div className="seg" role="radiogroup" aria-label="検索する項目">
          {(
            [
              ['all', 'すべて'],
              ['title', 'タイトル'],
              ['content', '本文']
            ] as const
          ).map(([v, l]) => (
            <button key={v} role="radio" aria-checked={field === v} className={field === v ? 'on' : ''} onClick={() => update((n) => (v === 'all' ? n.delete('field') : n.set('field', v)))}>
              {l}
            </button>
          ))}
        </div>
        <select value={sort} onChange={(e) => update((n) => (e.target.value === 'relevance' ? n.delete('sort') : n.set('sort', e.target.value)))} aria-label="並び順">
          <option value="relevance">関連度順</option>
          <option value="updated">更新日の新しい順</option>
          <option value="end">契約満了日の近い順</option>
        </select>
      </div>
      {help ? (
        <div className="search-help">
          <div>
            <strong>書き方</strong>：語をスペースで区切るとすべてを含む文書、<code>"語句"</code> はそのままの並び、<code>部署:</code> <code>相手:</code> <code>種別:</code> <code>状態:</code> <code>区分:</code> <code>年:</code> で絞り込み、<code>タイトル:</code> <code>本文:</code> で検索する項目を指定、<code>満了&lt;2027-03-31</code> で契約満了日の範囲。
          </div>
          <ul>
            {EXAMPLES.map(([ex, what]) => (
              <li key={ex}>
                <button className="link mono" onClick={() => (setText(ex), update((n) => n.set('q', ex)))}>
                  {ex}
                </button>
                <span className="muted small">{what}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="search-layout">
        <aside className="facets" aria-label="絞り込み">
          {FACETS.map((f) => (
            <Facet key={f.facet} label={f.label} counts={res?.facets[f.facet] ?? {}} selected={sp.getAll(f.key)} onToggle={(v) => toggle(f.key, v)} sortByName={f.facet === 'year'} />
          ))}
          <div className="facet">
            <div className="facet-head">契約満了日</div>
            <label className="small">
              から
              <input type="date" value={endAfter ?? ''} onChange={(e) => update((n) => (e.target.value ? n.set('ea', e.target.value) : n.delete('ea')))} />
            </label>
            <label className="small">
              まで
              <input type="date" value={endBefore ?? ''} onChange={(e) => update((n) => (e.target.value ? n.set('eb', e.target.value) : n.delete('eb')))} />
            </label>
          </div>
        </aside>
        <section className="results">
          <div className="results-head">
            {res ? (
              <span>
                <strong>{res.total.toLocaleString('ja-JP')}</strong> 件<span className="muted small">（{res.ms} ms）</span>
              </span>
            ) : (
              <span />
            )}
            {chips.length ? (
              <div className="chips">
                {chips.map((c) => (
                  <button key={c.key + c.value} className="chip-btn" onClick={() => toggle(c.key, c.value)} aria-label={`${c.label} を外す`}>
                    {c.label} <X size={13} />
                  </button>
                ))}
                <button className="link small" onClick={() => setSp(q ? { q } : {})}>
                  すべて外す
                </button>
              </div>
            ) : null}
          </div>
          {res && queryConditions(res.query.fromQuery).length ? (
            <div className="query-terms">
              <span className="muted">検索式の条件</span>
              {queryConditions(res.query.fromQuery).map((t) => (
                <span key={t} className="tag">
                  {t}
                </span>
              ))}
            </div>
          ) : null}
          {res?.query.ignored.length || res?.query.unmatched.length ? (
            <div className="notice notice-warn">
              <CircleAlert size={16} />
              {res.query.unmatched.length ? <span>一致する名前がありません：{res.query.unmatched.join('、')}　</span> : null}
              {res.query.ignored.length ? <span>使えない指定を無視しました：{res.query.ignored.join('、')}</span> : null}
            </div>
          ) : null}
          {r.isLoading ? <Loading /> : null}
          {r.error ? <ErrorBox error={r.error} /> : null}
          {res && res.hits.length === 0 ? (
            <Card>
              <Empty>
                一致する文書はありません。語を減らすか、絞り込みを外してみてください。
                <br />
                <span className="small">閲覧権限のない文書は結果に表示されません。</span>
              </Empty>
            </Card>
          ) : null}
          <ol className={`hits ${r.isFetching ? 'fetching' : ''}`}>
            {res?.hits.map((h) => (
              <li key={h.id} className="hit">
                <div className="hit-title">
                  <FileText size={16} />
                  <Link to={`/documents/${h.id}`}>
                    <Highlighted text={h.titleHl} />
                  </Link>
                  {h.confidentiality === '機密' ? (
                    <span className="badge badge-secret">
                      <Lock size={11} /> 機密
                    </span>
                  ) : null}
                </div>
                <div className="hit-meta">
                  <span className="pill">{h.type}</span>
                  <span>{h.department}</span>
                  {h.partner ? (
                    <span>
                      <Highlighted text={h.partnerHl ?? h.partner} />
                    </span>
                  ) : null}
                  {h.contract_number ? <span className="mono">{h.contract_number}</span> : null}
                  <span className="mono">版 {h.version}</span>
                  <DocStatusBadge status={h.status} />
                </div>
                {h.snippet ? (
                  <p className="hit-snippet">
                    <Highlighted text={h.snippet} />
                  </p>
                ) : null}
                <div className="hit-foot muted small">
                  {h.matchedIn.length ? <span>一致：{h.matchedIn.map((m) => FIELD_LABEL[m] ?? m).join('・')}</span> : null}
                  <span>更新 {dateTime(new Date(h.updated_ts * 1000)).slice(0, 10)}</span>
                  {h.end_ts ? <span>契約満了 {dateTime(new Date(h.end_ts * 1000)).slice(0, 10)}</span> : null}
                  <span>{h.file_name}</span>
                </div>
              </li>
            ))}
          </ol>
          {res ? <Pager page={res.page} pages={res.pages} onPage={(p) => setSp((n) => (n.set('page', String(p)), n))} /> : null}
        </section>
      </div>
    </>
  );
}

function Facet({ label, counts, selected, onToggle, sortByName }: { label: string; counts: Record<string, number>; selected: string[]; onToggle: (v: string) => void; sortByName?: boolean }) {
  const [more, setMore] = useState(false);
  const [filter, setFilter] = useState('');
  const entries = Object.entries(counts);
  for (const s of selected) if (!(s in counts)) entries.push([s, 0]);
  entries.sort((a, b) => (sortByName ? b[0].localeCompare(a[0]) : b[1] - a[1] || a[0].localeCompare(b[0], 'ja')));
  const shown = entries.filter(([v]) => !filter || v.includes(filter));
  const list = more || filter ? shown : shown.slice(0, 6);
  return (
    <div className="facet">
      <div className="facet-head">{label}</div>
      {entries.length > 8 ? <input className="facet-filter" placeholder={`${label}を絞り込み`} value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={`${label}を絞り込み`} /> : null}
      {list.length === 0 ? <div className="muted small">該当なし</div> : null}
      {list.map(([v, n]) => (
        <label key={v} className="facet-row">
          <input type="checkbox" checked={selected.includes(v)} onChange={() => onToggle(v)} />
          <span className="facet-name">{v}</span>
          <span className="facet-count">{n}</span>
        </label>
      ))}
      {!filter && shown.length > 6 ? (
        <button className="link small" onClick={() => setMore((m) => !m)}>
          {more ? '閉じる' : `ほか ${shown.length - 6} 件`}
        </button>
      ) : null}
    </div>
  );
}

interface QueryFilters {
  departments: string[];
  partners: string[];
  types: string[];
  statuses: string[];
  years: number[];
  confidentiality: string[];
  endBefore: string | null;
  endAfter: string | null;
}

/** The conditions the prefixes in the query resolved to, e.g. 相手:青葉 → 取引先＝株式会社青葉物流. */
function queryConditions(f: QueryFilters | undefined): string[] {
  if (!f) return [];
  const list = (label: string, v: (string | number)[]) => (v.length ? [`${label}＝${v.join(' または ')}`] : []);
  return [
    ...list('部署', f.departments),
    ...list('取引先', f.partners),
    ...list('文書種別', f.types),
    ...list('状態', f.statuses),
    ...list('年', f.years),
    ...list('機密区分', f.confidentiality),
    ...(f.endAfter ? [`満了日 ${f.endAfter} 以降`] : []),
    ...(f.endBefore ? [`満了日 ${f.endBefore} 以前`] : [])
  ];
}
