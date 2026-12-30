import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, FolderOpen, Lock, Sparkles, Upload } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { dateTime } from '../../../shared/format';
import { api, upload } from '../api';
import { Button, Card, ConfBadge, DocStatusBadge, Empty, ErrorBox, Field, Loading, Modal, PageHead, Pager } from '../components/ui';
import { useLookup } from '../lookup';
import { useToast } from '../toast';
import type { DocRow, Level } from '../types';

interface Library {
  id: number;
  code: string;
  name: string;
  description: string;
  department: string | null;
  level: Level;
  count: number;
}

const LEVEL: Record<Level, string> = { read: '閲覧', edit: '編集', manage: 'フルコントロール' };

export function LibrariesPage() {
  const { libraryId } = useParams();
  const libs = useQuery({ queryKey: ['libraries'], queryFn: () => api<Library[]>('/libraries') });
  if (libs.isLoading) return <Loading />;
  if (libs.error || !libs.data) return <ErrorBox error={libs.error} />;
  const lib = libs.data.find((l) => String(l.id) === libraryId);
  if (lib) return <LibraryView lib={lib} />;
  return (
    <>
      <PageHead title="文書ライブラリ" sub="アクセス権のあるライブラリだけが表示されます。" />
      <div className="lib-grid">
        {libs.data.map((l) => (
          <Link key={l.id} to={`/libraries/${l.id}`} className="lib-card">
            <FolderOpen size={22} />
            <div>
              <div className="lib-name">{l.name}</div>
              <div className="muted small">{l.description}</div>
            </div>
            <div className="lib-meta">
              <strong>{l.count}</strong> 件<span className="pill">{LEVEL[l.level]}</span>
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}

function LibraryView({ lib }: { lib: Library }) {
  const [sp, setSp] = useSearchParams();
  const lookup = useLookup();
  const [uploading, setUploading] = useState(false);
  const filters = { library: lib.id, type: sp.get('type') ?? '', status: sp.get('status') ?? '', q: sp.get('q') ?? '', sort: sp.get('sort') ?? 'updated', page: Number(sp.get('page') ?? 1), mine: sp.get('mine') ?? '' };
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    if (k !== 'page') n.delete('page');
    setSp(n, { replace: true });
  };
  const docs = useQuery({ queryKey: ['documents', filters], queryFn: () => api<{ total: number; page: number; pages: number; rows: DocRow[] }>('/documents', { query: filters }) });
  return (
    <>
      <PageHead
        crumbs={<Link to="/libraries">文書ライブラリ</Link>}
        title={lib.name}
        sub={`${lib.description}・あなたの権限：${LEVEL[lib.level]}`}
        actions={
          lib.level !== 'read' ? (
            <Button kind="primary" onClick={() => setUploading(true)}>
              <Upload size={16} /> 文書をアップロード
            </Button>
          ) : null
        }
      />
      <Card pad={false}>
        <div className="toolbar">
          <input className="w-search" placeholder="タイトルで絞り込み" value={filters.q} onChange={(e) => set('q', e.target.value)} aria-label="タイトルで絞り込み" />
          <select value={filters.type} onChange={(e) => set('type', e.target.value)} aria-label="種別">
            <option value="">すべての種別</option>
            {lookup.data?.types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <select value={filters.status} onChange={(e) => set('status', e.target.value)} aria-label="状態">
            <option value="">すべての状態</option>
            {['下書き', '承認待ち', '承認済', '差戻し'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <label className="check">
            <input type="checkbox" checked={Boolean(filters.mine)} onChange={(e) => set('mine', e.target.checked ? '1' : '')} /> 自分がチェックアウト中
          </label>
          <select value={filters.sort} onChange={(e) => set('sort', e.target.value)} aria-label="並び順" className="push">
            <option value="updated">更新日の新しい順</option>
            <option value="created">作成日の新しい順</option>
            <option value="title">タイトル順</option>
          </select>
        </div>
        {docs.isLoading ? (
          <Loading />
        ) : docs.error ? (
          <ErrorBox error={docs.error} />
        ) : docs.data!.rows.length === 0 ? (
          <Empty>条件に合う文書はありません</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>タイトル</th>
                <th>種別</th>
                <th>取引先</th>
                <th>版</th>
                <th>状態</th>
                <th>更新</th>
              </tr>
            </thead>
            <tbody>
              {docs.data!.rows.map((d) => (
                <tr key={d.id}>
                  <td>
                    <Link to={`/documents/${d.id}`} className="doc-link">
                      <FileText size={15} />
                      {d.title}
                    </Link>
                    <div className="row-badges">
                      {d.confidentiality !== '社内' ? <ConfBadge value={d.confidentiality} /> : null}
                      {d.checkedOutBy ? (
                        <span className="badge badge-lock">
                          <Lock size={11} /> {d.checkedOutBy} がチェックアウト中
                        </span>
                      ) : null}
                      {d.legal_hold ? <span className="badge badge-hold">リーガルホールド</span> : null}
                    </div>
                  </td>
                  <td>{d.type}</td>
                  <td>{d.partner ?? <span className="muted">—</span>}</td>
                  <td className="mono">{d.version}</td>
                  <td>
                    <DocStatusBadge status={d.status} />
                  </td>
                  <td className="nowrap">
                    {dateTime(d.updated_at)}
                    <div className="muted small">{d.modifiedBy}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="table-foot">
          <span className="muted">{docs.data?.total ?? 0} 件</span>
          <Pager page={docs.data?.page ?? 1} pages={docs.data?.pages ?? 1} onPage={(p) => set('page', String(p))} />
        </div>
      </Card>
      {uploading ? <UploadDialog libraryId={lib.id} onClose={() => setUploading(false)} /> : null}
    </>
  );
}

interface Analysis {
  title: string;
  types: { code: string; name: string; score: number; matched: string[]; id: number | null }[];
  terms: { partner: string | null };
  partner: { id: number; name: string } | null;
  noText: boolean;
}

function UploadDialog({ libraryId, onClose }: { libraryId: number; onClose: () => void }) {
  const lookup = useLookup();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [form, setForm] = useState({ title: '', typeId: 0, partnerId: 0, confidentiality: '社内', tags: '', description: '', comment: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pickFile = async (f: File | null) => {
    setFile(f);
    setAnalysis(null);
    if (!f) return;
    setForm((s) => ({ ...s, title: s.title || f.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ') }));
    try {
      const a = await upload<Analysis>('/contracts/analyze', f);
      setAnalysis(a);
      setForm((s) => ({ ...s, typeId: s.typeId || (a.types[0]?.id ?? 0), partnerId: s.partnerId || (a.partner?.id ?? 0) }));
    } catch {
      setAnalysis(null);
    }
  };
  const submit = async () => {
    if (!file) return setError('ファイルを選んでください');
    if (!form.typeId) return setError('文書種別を選んでください');
    setBusy(true);
    setError(null);
    try {
      const r = await upload<{ id: number; version: string }>('/documents', file, {
        meta: { libraryId, typeId: Number(form.typeId), title: form.title, description: form.description, partnerId: form.partnerId ? Number(form.partnerId) : null, confidentiality: form.confidentiality, tags: form.tags.split(/[,、\s]+/).filter(Boolean), comment: form.comment }
      });
      toast('ok', `登録しました（版 ${r.version}）`);
      void qc.invalidateQueries({ queryKey: ['documents'] });
      nav(`/documents/${r.id}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const type = lookup.data?.types.find((t) => t.id === Number(form.typeId));
  return (
    <Modal
      title="文書をアップロード"
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose}>キャンセル</Button>
          <Button kind="primary" onClick={submit} busy={busy}>
            登録する
          </Button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="ファイル" hint="PDF・Word・Excel・テキスト・画像（25MBまで）">
          <input type="file" accept=".pdf,.docx,.xlsx,.txt,.md,.csv,.png,.jpg,.jpeg" onChange={(e) => void pickFile(e.target.files?.[0] ?? null)} />
        </Field>
        <Field label="タイトル">
          <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </Field>
        <Field label="文書種別" hint={type ? `保存期間：${type.retention}${type.requires_approval ? '・承認が必要' : ''}` : undefined}>
          <select value={form.typeId} onChange={(e) => setForm({ ...form, typeId: Number(e.target.value) })}>
            <option value={0}>選んでください</option>
            {lookup.data?.types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </Field>
        {analysis && analysis.types.length ? (
          <div className="suggest">
            <Sparkles size={15} />
            <div>
              <div className="small">本文から推定した種別（キーワードの一致）</div>
              {analysis.types.map((t) => (
                <button key={t.code} type="button" className={`suggest-chip ${Number(form.typeId) === t.id ? 'on' : ''}`} onClick={() => t.id && setForm({ ...form, typeId: t.id })}>
                  {t.name}
                  <span className="muted">（{t.matched.slice(0, 3).join('・')}）</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <Field label="取引先" hint={analysis?.terms.partner && !analysis.partner ? `本文の相手方「${analysis.terms.partner}」は取引先に未登録です` : undefined}>
          <select value={form.partnerId} onChange={(e) => setForm({ ...form, partnerId: Number(e.target.value) })}>
            <option value={0}>なし</option>
            {lookup.data?.partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="機密区分" hint={form.confidentiality === '機密' ? '機密文書は登録者と法務だけが閲覧できる個別の権限になります' : undefined}>
          <select value={form.confidentiality} onChange={(e) => setForm({ ...form, confidentiality: e.target.value })}>
            <option>公開</option>
            <option>社内</option>
            <option>機密</option>
          </select>
        </Field>
        <Field label="タグ" hint="カンマかスペースで区切る">
          <input value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} />
        </Field>
        <Field label="説明">
          <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <Field label="版のコメント">
          <input value={form.comment} onChange={(e) => setForm({ ...form, comment: e.target.value })} placeholder="新規作成" />
        </Field>
      </div>
      {error ? <div className="field-error">{error}</div> : null}
    </Modal>
  );
}
