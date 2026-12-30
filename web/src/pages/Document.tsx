import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ChevronDown, ChevronRight, Download, Eye, GitCompare, Lock, LockOpen, RotateCcw, Stamp, Trash, Upload } from 'lucide-react';
import { Fragment, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { bytes, dateTime, yen } from '../../../shared/format';
import { api, upload } from '../api';
import { DiffView } from '../components/DiffView';
import { PdfView } from '../components/PdfView';
import { Button, Card, ConfBadge, ContractStatusBadge, DocStatusBadge, Empty, ErrorBox, Field, Loading, Modal, PageHead, Tabs, useConfirm } from '../components/ui';
import { useLookup } from '../lookup';
import { useMe } from '../session';
import { useToast } from '../toast';
import type { Approval, DocDetail, Level, VersionInfo } from '../types';

type Tab = 'preview' | 'properties' | 'versions' | 'approval' | 'access' | 'audit';

const META_LABEL: Record<string, string> = {
  title: 'タイトル',
  type: '文書種別',
  department: '部署',
  partner: '取引先',
  contract: '契約番号',
  confidentiality: '機密区分',
  tags: 'タグ',
  description: '説明',
  status: '状態',
  contractStart: '契約開始日',
  contractEnd: '契約終了日',
  amount: '契約金額',
  contractStatus: '契約の状態'
};

export const metaValue = (k: string, v: unknown) => (v === null || v === undefined || v === '' ? '—' : k === 'amount' ? yen(v as number) : Array.isArray(v) ? (v.length ? v.join('、') : '—') : String(v));

export function DocumentPage() {
  const { id } = useParams();
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as Tab) ?? 'preview';
  const setTab = (t: Tab) => setSp((p) => (p.set('tab', t), p), { replace: true });
  const q = useQuery({ queryKey: ['document', id], queryFn: () => api<DocDetail>(`/documents/${id}`) });
  const [shown, setShown] = useState<number | null>(null);
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} />;
  const d = q.data;
  const current = d.versions.find((v) => v.current)!;
  const version = d.versions.find((v) => v.id === shown) ?? current;
  const openApproval = d.approvals.find((a) => a.status === '進行中');
  return (
    <>
      <PageHead
        crumbs={
          <>
            <Link to={`/libraries/${d.libraryId}`}>{d.library}</Link>
            {d.contract ? (
              <>
                {' '}
                / <Link to={`/contracts/${d.contract.id}`}>{d.contract.number}</Link>
              </>
            ) : null}
          </>
        }
        title={d.title}
        sub={
          <span className="head-badges">
            <DocStatusBadge status={d.status} />
            <ConfBadge value={d.confidentiality} />
            <span className="badge badge-plain mono">版 {current.label}</span>
            <span className="muted">{d.type}</span>
            {d.partner ? <Link to={`/partners/${d.partnerId}`}>{d.partner}</Link> : null}
            {d.legal_hold ? <span className="badge badge-hold">リーガルホールド</span> : null}
          </span>
        }
        actions={<DocActions d={d} current={current} openApproval={openApproval} />}
      />
      {d.checkedOutBy ? (
        <div className="notice notice-lock">
          <Lock size={16} /> {d.checkedOutBy} さんが {dateTime(d.checked_out_at!)} からチェックアウトしています。チェックインされるまで、ほかの人は新しい版を保存できません。
        </div>
      ) : null}
      {d.deleted_at ? <div className="notice notice-danger">この文書はごみ箱にあります。</div> : null}
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { id: 'preview', label: 'プレビュー' },
          { id: 'properties', label: 'プロパティ' },
          { id: 'versions', label: '版の履歴', count: d.versions.length },
          { id: 'approval', label: '承認', count: openApproval ? openApproval.steps.length : undefined },
          { id: 'access', label: 'アクセス権' },
          { id: 'audit', label: '操作履歴', count: d.events.length }
        ]}
      />
      {tab === 'preview' ? <Preview d={d} v={version} onReset={version.id !== current.id ? () => setShown(null) : undefined} /> : null}
      {tab === 'properties' ? <Properties d={d} /> : null}
      {tab === 'versions' ? (
        <Versions
          d={d}
          onShow={(v) => {
            setShown(v);
            setTab('preview');
          }}
        />
      ) : null}
      {tab === 'approval' ? <ApprovalTab d={d} /> : null}
      {tab === 'access' ? <Access d={d} /> : null}
      {tab === 'audit' ? <AuditTrail d={d} /> : null}
    </>
  );
}

function useRefresh(id: number) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['document', String(id)] });
    void qc.invalidateQueries({ queryKey: ['documents'] });
    void qc.invalidateQueries({ queryKey: ['me'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
}

function DocActions({ d, current, openApproval }: { d: DocDetail; current: VersionInfo; openApproval?: Approval }) {
  const me = useMe();
  const toast = useToast();
  const refresh = useRefresh(d.id);
  const nav = useNavigate();
  const [newVersion, setNewVersion] = useState(false);
  const [submit, setSubmit] = useState(false);
  const [hold, setHold] = useState(false);
  const [ask, confirmDialog] = useConfirm();
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => api(`/documents/${d.id}/${path}`, { body: body ?? {} }),
    onSuccess: (_r, v) => {
      toast('ok', { checkout: 'チェックアウトしました', 'discard-checkout': 'チェックアウトを破棄しました', trash: 'ごみ箱に移動しました', untrash: '元に戻しました' }[v.path] ?? '更新しました');
      refresh();
      if (v.path === 'trash') nav(`/libraries/${d.libraryId}`);
    },
    onError: (e) => toast('error', (e as Error).message)
  });
  const edit = d.level === 'edit' || d.level === 'manage';
  const mineLock = d.checked_out_by === me.id;
  const busy = act.isPending;
  if (d.deleted_at)
    return d.level === 'manage' ? (
      <Button onClick={() => act.mutate({ path: 'untrash' })} busy={busy}>
        <RotateCcw size={16} /> ごみ箱から戻す
      </Button>
    ) : null;
  return (
    <>
      <a className="btn btn-secondary" href={`/api/documents/${d.id}/versions/${current.id}/file?download=1`}>
        <Download size={16} /> ダウンロード
      </a>
      {edit && !d.checked_out_by && d.status !== '承認待ち' ? (
        <Button onClick={() => act.mutate({ path: 'checkout' })} busy={busy}>
          <Lock size={16} /> チェックアウト
        </Button>
      ) : null}
      {edit && (mineLock || !d.checked_out_by) && d.status !== '承認待ち' ? (
        <Button kind={mineLock ? 'primary' : 'secondary'} onClick={() => setNewVersion(true)}>
          <Upload size={16} /> {mineLock ? 'チェックイン（新しい版）' : '新しい版をアップロード'}
        </Button>
      ) : null}
      {d.checked_out_by && (mineLock || d.level === 'manage') ? (
        <Button kind="ghost" onClick={() => act.mutate({ path: 'discard-checkout' })} busy={busy}>
          <LockOpen size={16} /> チェックアウトの破棄
        </Button>
      ) : null}
      {edit && d.requires_approval && (d.status === '下書き' || d.status === '差戻し') && !openApproval ? (
        <Button kind="primary" onClick={() => setSubmit(true)} disabled={Boolean(d.checked_out_by)} title={d.checked_out_by ? 'チェックインしてから申請してください' : undefined}>
          <Stamp size={16} /> 承認を申請
        </Button>
      ) : null}
      {me.role === 'legal' || me.role === 'admin' ? (
        <Button kind="ghost" onClick={() => setHold(true)}>
          <Archive size={16} /> {d.legal_hold ? 'ホールド解除' : 'リーガルホールド'}
        </Button>
      ) : null}
      {d.level === 'manage' && !d.legal_hold && d.status !== '承認待ち' ? (
        <Button kind="ghost" onClick={() => ask('この文書をごみ箱に移動します。', 'ごみ箱へ移動', () => act.mutate({ path: 'trash' }), true)} aria-label="ごみ箱へ">
          <Trash size={16} />
        </Button>
      ) : null}
      {newVersion ? <NewVersionDialog d={d} onClose={() => setNewVersion(false)} /> : null}
      {submit ? <SubmitDialog d={d} onClose={() => setSubmit(false)} /> : null}
      {hold ? <HoldDialog d={d} onClose={() => setHold(false)} /> : null}
      {confirmDialog}
    </>
  );
}

function NewVersionDialog({ d, onClose }: { d: DocDetail; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefresh(d.id);
  const [file, setFile] = useState<File | null>(null);
  const [comment, setComment] = useState('');
  const [kind, setKind] = useState<'minor' | 'major'>('minor');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!file) return setError('ファイルを選んでください');
    setBusy(true);
    setError(null);
    try {
      const r = await upload<{ version: string }>(`/documents/${d.id}/versions`, file, { comment, kind });
      toast('ok', `版 ${r.version} を保存しました`);
      refresh();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="新しい版を保存"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>キャンセル</Button>
          <Button kind="primary" onClick={save} busy={busy}>
            保存してチェックイン
          </Button>
        </>
      }
    >
      <Field label="ファイル">
        <input type="file" accept=".pdf,.docx,.xlsx,.txt,.md,.csv,.png,.jpg,.jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </Field>
      <Field label="変更内容（版のコメント）">
        <textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="例：第7条（損害賠償）に上限を追加" />
      </Field>
      {d.requires_approval ? (
        <p className="muted small">この種別は承認が必要なため、下書き（0.x / 1.x）として保存されます。承認されると次の整数の版（1.0, 2.0 …）になります。</p>
      ) : (
        <Field label="版の種類">
          <select value={kind} onChange={(e) => setKind(e.target.value as 'minor' | 'major')}>
            <option value="minor">小さな変更（例 1.0 → 1.1）</option>
            <option value="major">大きな変更（例 1.0 → 2.0）</option>
          </select>
        </Field>
      )}
      {error ? <div className="field-error">{error}</div> : null}
    </Modal>
  );
}

function SubmitDialog({ d, onClose }: { d: DocDetail; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefresh(d.id);
  const [note, setNote] = useState('');
  const m = useMutation({
    mutationFn: () => api(`/documents/${d.id}/submit`, { body: { note } }),
    onSuccess: () => {
      toast('ok', '承認を申請しました');
      refresh();
      onClose();
    },
    onError: (e) => toast('error', (e as Error).message)
  });
  const amount = d.contract?.amount ?? null;
  return (
    <Modal
      title="承認を申請"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>キャンセル</Button>
          <Button kind="primary" onClick={() => m.mutate()} busy={m.isPending}>
            申請する
          </Button>
        </>
      }
    >
      <p>最新の下書き（版 {d.versions.find((v) => v.current)?.label}）を承認に回します。承認ルートは次の規則で自動的に決まります。</p>
      <ul className="rules">
        <li className="on">上長承認（必須）</li>
        <li className={d.is_contract || d.confidentiality === '機密' ? 'on' : ''}>法務確認（契約書・機密文書）</li>
        <li className={amount !== null && amount >= 10_000_000 ? 'on' : ''}>役員決裁（契約金額 1,000万円以上{amount !== null ? `：この契約は ${yen(amount)}` : ''}）</li>
      </ul>
      <Field label="承認者へのコメント">
        <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Modal>
  );
}

function HoldDialog({ d, onClose }: { d: DocDetail; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefresh(d.id);
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: () => api(`/documents/${d.id}/hold`, { body: { hold: !d.legal_hold, reason } }),
    onSuccess: () => {
      toast('ok', d.legal_hold ? 'リーガルホールドを解除しました' : 'リーガルホールドを設定しました');
      refresh();
      onClose();
    },
    onError: (e) => toast('error', (e as Error).message)
  });
  return (
    <Modal
      title={d.legal_hold ? 'リーガルホールドを解除' : 'リーガルホールドを設定'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>キャンセル</Button>
          <Button kind="primary" onClick={() => m.mutate()} busy={m.isPending}>
            {d.legal_hold ? '解除する' : '設定する'}
          </Button>
        </>
      }
    >
      <p className="muted">リーガルホールド中の文書は、保存期間が過ぎても廃棄・削除できません。</p>
      <Field label="理由">
        <textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Modal>
  );
}

function Preview({ d, v, onReset }: { d: DocDetail; v: VersionInfo; onReset?: () => void }) {
  const url = `/api/documents/${d.id}/versions/${v.id}`;
  const p = useQuery({ queryKey: ['preview', d.id, v.id], queryFn: () => api<{ kind: string; html?: string; text?: string }>(`/documents/${d.id}/versions/${v.id}/preview`) });
  return (
    <div className="preview-layout">
      <Card pad={false} className="preview-card">
        <div className="preview-bar">
          <span>
            <strong>{v.file_name}</strong> <span className="muted">版 {v.label}・{bytes(v.size)}・{dateTime(v.created_at)}</span>
          </span>
          {onReset ? (
            <button className="link" onClick={onReset}>
              最新の版を表示
            </button>
          ) : null}
        </div>
        <div className="preview-body">
          {p.isLoading ? <Loading /> : null}
          {p.data?.kind === 'pdf' ? <PdfView url={`${url}/file`} /> : null}
          {p.data?.kind === 'html' ? <div className="docx-page" dangerouslySetInnerHTML={{ __html: p.data.html ?? '' }} /> : null}
          {p.data?.kind === 'text' ? <pre className="text-page">{p.data.text}</pre> : null}
          {p.data?.kind === 'image' ? <img className="img-page" src={`${url}/file`} alt={v.file_name} /> : null}
          {p.data?.kind === 'none' ? <Empty>この形式はプレビューできません。ダウンロードして確認してください。</Empty> : null}
        </div>
      </Card>
      <Card title="この版の情報" className="side-info">
        <dl className="meta">
          {Object.entries(v.metadata)
            .filter(([k]) => META_LABEL[k])
            .map(([k, val]) => (
              <Fragment key={k}>
                <dt>{META_LABEL[k]}</dt>
                <dd>{metaValue(k, val)}</dd>
              </Fragment>
            ))}
          <dt>SHA-256</dt>
          <dd className="mono small break">{v.sha256.slice(0, 16)}…</dd>
        </dl>
      </Card>
    </div>
  );
}

function Properties({ d }: { d: DocDetail }) {
  const lookup = useLookup();
  const toast = useToast();
  const refresh = useRefresh(d.id);
  const edit = (d.level === 'edit' || d.level === 'manage') && d.status !== '承認待ち';
  const [f, setF] = useState({ title: d.title, description: d.description, typeId: d.type_id, partnerId: d.partnerId ?? 0, confidentiality: d.confidentiality, tags: d.tags.join('、') });
  const m = useMutation({
    mutationFn: () => api(`/documents/${d.id}`, { method: 'PATCH', body: { title: f.title, description: f.description, typeId: Number(f.typeId), partnerId: f.partnerId ? Number(f.partnerId) : null, confidentiality: f.confidentiality, tags: f.tags.split(/[,、\s]+/).filter(Boolean) } }),
    onSuccess: () => {
      toast('ok', 'プロパティを保存しました（操作履歴に変更前後が記録されます）');
      refresh();
    },
    onError: (e) => toast('error', (e as Error).message)
  });
  const r = d.retention;
  return (
    <div className="grid-2">
      <Card title="プロパティ">
        <div className="form-grid one">
          <Field label="タイトル">
            <input value={f.title} disabled={!edit} onChange={(e) => setF({ ...f, title: e.target.value })} />
          </Field>
          <Field label="説明">
            <textarea rows={2} value={f.description} disabled={!edit} onChange={(e) => setF({ ...f, description: e.target.value })} />
          </Field>
          <Field label="文書種別">
            <select value={f.typeId} disabled={!edit} onChange={(e) => setF({ ...f, typeId: Number(e.target.value) })}>
              {lookup.data?.types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="取引先">
            <select value={f.partnerId} disabled={!edit} onChange={(e) => setF({ ...f, partnerId: Number(e.target.value) })}>
              <option value={0}>なし</option>
              {lookup.data?.partners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="機密区分" hint={f.confidentiality === '機密' && d.confidentiality !== '機密' ? '機密にすると、権限がライブラリから切り離されます' : undefined}>
            <select value={f.confidentiality} disabled={!edit} onChange={(e) => setF({ ...f, confidentiality: e.target.value as DocDetail['confidentiality'] })}>
              <option>公開</option>
              <option>社内</option>
              <option>機密</option>
            </select>
          </Field>
          <Field label="タグ">
            <input value={f.tags} disabled={!edit} onChange={(e) => setF({ ...f, tags: e.target.value })} />
          </Field>
        </div>
        {edit ? (
          <div className="form-actions">
            <Button kind="primary" onClick={() => m.mutate()} busy={m.isPending}>
              保存
            </Button>
          </div>
        ) : null}
      </Card>
      <div className="stack">
        <Card title="管理情報">
          <dl className="meta">
            <dt>ライブラリ</dt>
            <dd>{d.library}</dd>
            <dt>部署</dt>
            <dd>{d.department}</dd>
            <dt>作成</dt>
            <dd>
              {d.createdBy}・{dateTime(d.created_at)}
            </dd>
            <dt>最終更新</dt>
            <dd>{dateTime(d.updated_at)}</dd>
            <dt>承認</dt>
            <dd>{d.requires_approval ? '必要（下書き → 承認で版が確定）' : '不要'}</dd>
          </dl>
        </Card>
        {d.contract ? (
          <Card title="契約">
            <dl className="meta">
              <dt>契約番号</dt>
              <dd>
                <Link to={`/contracts/${d.contract.id}`}>{d.contract.number}</Link> <ContractStatusBadge status={d.contract.status} />
              </dd>
              <dt>期間</dt>
              <dd>
                {d.contract.start_date} 〜 {d.contract.end_date ?? '定めなし'}
                {d.contract.auto_renew ? '（自動更新）' : ''}
              </dd>
              <dt>金額</dt>
              <dd>{yen(d.contract.amount)}</dd>
            </dl>
          </Card>
        ) : null}
        <Card title="保存期間">
          <dl className="meta">
            <dt>保存ラベル</dt>
            <dd>
              {r.label}
              <div className="muted small">{r.describe}</div>
            </dd>
            <dt>状態</dt>
            <dd>{r.state === 'held' ? 'リーガルホールド中（廃棄不可）' : r.state === 'due' ? `保存期間満了（${r.until}）` : r.until ? `${r.until} まで保存` : '契約の終了後に確定'}</dd>
          </dl>
        </Card>
      </div>
    </div>
  );
}

function Versions({ d, onShow }: { d: DocDetail; onShow: (id: number) => void }) {
  const me = useMe();
  const toast = useToast();
  const refresh = useRefresh(d.id);
  const [open, setOpen] = useState<number | null>(d.versions[0]?.id ?? null);
  const [cmp, setCmp] = useState<{ a: number; b: number } | null>(null);
  const [pick, setPick] = useState<number[]>([]);
  const [ask, confirmDialog] = useConfirm();
  const edit = (d.level === 'edit' || d.level === 'manage') && d.status !== '承認待ち' && (!d.checked_out_by || d.checked_out_by === me.id);
  const restore = useMutation({
    mutationFn: (versionId: number) => api<{ version: string }>(`/documents/${d.id}/restore`, { body: { versionId } }),
    onSuccess: (r) => {
      toast('ok', `版 ${r.version} として復元しました`);
      refresh();
    },
    onError: (e) => toast('error', (e as Error).message)
  });
  const toggle = (id: number) => setPick((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p.slice(-1), id]));
  const ordered = (ids: number[]) => {
    const [x, y] = ids.map((id) => d.versions.findIndex((v) => v.id === id));
    return x > y ? { a: ids[0], b: ids[1] } : { a: ids[1], b: ids[0] };
  };
  return (
    <Card
      title="版の履歴"
      pad={false}
      actions={
        <Button disabled={pick.length !== 2} onClick={() => setCmp(ordered(pick))}>
          <GitCompare size={16} /> 選んだ2つの版を比較
        </Button>
      }
    >
      <table className="table versions">
        <thead>
          <tr>
            <th className="w-check" aria-label="比較" />
            <th>版</th>
            <th>更新日時</th>
            <th>更新者</th>
            <th className="num">サイズ</th>
            <th>コメント</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {d.versions.map((v, i) => {
            const prev = d.versions[i + 1];
            const changed = prev ? Object.keys(v.metadata).filter((k) => META_LABEL[k] && JSON.stringify(v.metadata[k]) !== JSON.stringify(prev.metadata[k])) : [];
            return (
              <Fragment key={v.id}>
                <tr className={v.current ? 'current' : ''}>
                  <td>
                    <input type="checkbox" checked={pick.includes(v.id)} onChange={() => toggle(v.id)} aria-label={`版 ${v.label} を比較に使う`} />
                  </td>
                  <td>
                    <button className="ver-toggle" onClick={() => setOpen(open === v.id ? null : v.id)} aria-expanded={open === v.id}>
                      {open === v.id ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                      <span className="mono strong">{v.label}</span>
                    </button>
                    {v.current ? <span className="badge badge-plain">最新</span> : null}
                    {v.published ? <span className="badge badge-ok">発行版</span> : v.draft ? <span className="badge badge-draft">下書き</span> : null}
                  </td>
                  <td className="nowrap">{dateTime(v.created_at)}</td>
                  <td>{v.modifiedBy}</td>
                  <td className="num">{bytes(v.size)}</td>
                  <td>{v.comment}</td>
                  <td className="row-actions">
                    <button className="icon-btn" title="表示" aria-label={`版 ${v.label} を表示`} onClick={() => onShow(v.id)}>
                      <Eye size={16} />
                    </button>
                    <a className="icon-btn" title="ダウンロード" aria-label={`版 ${v.label} をダウンロード`} href={`/api/documents/${d.id}/versions/${v.id}/file?download=1`}>
                      <Download size={16} />
                    </a>
                    {prev ? (
                      <button className="icon-btn" title="前の版と比較" aria-label={`版 ${v.label} を前の版と比較`} onClick={() => setCmp({ a: prev.id, b: v.id })}>
                        <GitCompare size={16} />
                      </button>
                    ) : null}
                    {edit && !v.current ? (
                      <button className="icon-btn" title="この版を復元" aria-label={`版 ${v.label} を復元`} onClick={() => ask(`版 ${v.label} の内容を、新しい下書きとして復元します。`, '復元する', () => restore.mutate(v.id))}>
                        <RotateCcw size={16} />
                      </button>
                    ) : null}
                  </td>
                </tr>
                {open === v.id ? (
                  <tr className="ver-meta">
                    <td />
                    <td colSpan={6}>
                      <div className="meta-grid">
                        {Object.entries(v.metadata)
                          .filter(([k]) => META_LABEL[k])
                          .map(([k, val]) => (
                            <div key={k} className={changed.includes(k) ? 'changed' : ''}>
                              <span className="mk">{META_LABEL[k]}</span>
                              <span className="mv">{metaValue(k, val)}</span>
                            </div>
                          ))}
                        <div>
                          <span className="mk">ファイル名</span>
                          <span className="mv">{v.file_name}</span>
                        </div>
                        <div>
                          <span className="mk">SHA-256</span>
                          <span className="mv mono small">{v.sha256.slice(0, 24)}…</span>
                        </div>
                      </div>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {confirmDialog}
      {cmp ? <CompareDialog docId={d.id} a={cmp.a} b={cmp.b} onClose={() => setCmp(null)} /> : null}
    </Card>
  );
}

interface Compare {
  a: { id: number; label: string; file: string; at: string };
  b: { id: number; label: string; file: string; at: string };
  sameFile: boolean;
  blocks: Parameters<typeof DiffView>[0]['blocks'];
  stats: { added: number; removed: number; changed: number };
  meta: { key: string; before: unknown; after: unknown }[];
}

function CompareDialog({ docId, a, b, onClose }: { docId: number; a: number; b: number; onClose: () => void }) {
  const q = useQuery({ queryKey: ['compare', docId, a, b], queryFn: () => api<Compare>(`/documents/${docId}/compare`, { query: { a, b } }) });
  return (
    <Modal title={q.data ? `版 ${q.data.a.label} → 版 ${q.data.b.label} の比較` : '版の比較'} onClose={onClose} wide>
      {q.isLoading ? <Loading /> : null}
      {q.error ? <ErrorBox error={q.error} /> : null}
      {q.data ? (
        <>
          <div className="diff-stats">
            <span className="d-add">追加 {q.data.stats.added}</span>
            <span className="d-del">削除 {q.data.stats.removed}</span>
            <span className="d-chg">変更 {q.data.stats.changed}</span>
            {q.data.sameFile ? <span className="muted">ファイルは同一（承認による発行など）</span> : null}
          </div>
          {q.data.meta.length ? (
            <table className="table compact">
              <thead>
                <tr>
                  <th>プロパティ</th>
                  <th>版 {q.data.a.label}</th>
                  <th>版 {q.data.b.label}</th>
                </tr>
              </thead>
              <tbody>
                {q.data.meta
                  .filter((m) => META_LABEL[m.key])
                  .map((m) => (
                    <tr key={m.key}>
                      <td>{META_LABEL[m.key]}</td>
                      <td className="d-del-text">{metaValue(m.key, m.before)}</td>
                      <td className="d-add-text">{metaValue(m.key, m.after)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          ) : null}
          <DiffView blocks={q.data.blocks} />
        </>
      ) : null}
    </Modal>
  );
}

const STEP_CLASS: Record<string, string> = { 承認: 'ok', 却下: 'rejected', 承認待ち: 'pending', 待機: 'wait', スキップ: 'skip' };

function ApprovalTab({ d }: { d: DocDetail }) {
  const me = useMe();
  const toast = useToast();
  const refresh = useRefresh(d.id);
  const [comment, setComment] = useState('');
  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: number; decision: 'approve' | 'reject' }) => api<{ published: string | null; next: string | null }>(`/approvals/${id}/decide`, { body: { decision, comment } }),
    onSuccess: (r, v) => {
      toast('ok', v.decision === 'reject' ? '差し戻しました' : r.published ? `承認しました。版 ${r.published} として発行されました` : `承認しました。次は「${r.next}」です`);
      setComment('');
      refresh();
    },
    onError: (e) => toast('error', (e as Error).message)
  });
  const cancel = useMutation({
    mutationFn: (id: number) => api(`/approvals/${id}/cancel`, { body: {} }),
    onSuccess: () => {
      toast('ok', '申請を取り消しました');
      refresh();
    },
    onError: (e) => toast('error', (e as Error).message)
  });
  if (!d.approvals.length) return <Card>{d.requires_approval ? <Empty>まだ承認の申請はありません。「承認を申請」から申請できます。</Empty> : <Empty>この種別は承認が不要です。</Empty>}</Card>;
  return (
    <div className="stack">
      {d.approvals.map((a) => {
        const mine = a.steps.find((s) => s.status === '承認待ち' && s.approver_id === me.id);
        return (
          <Card
            key={a.id}
            title={
              <>
                版 {a.version} の承認 <span className={`badge badge-${a.status === '承認' ? 'ok' : a.status === '進行中' ? 'pending' : a.status === '却下' ? 'rejected' : 'muted'}`}>{a.status === '却下' ? '差戻し' : a.status}</span>
              </>
            }
            actions={
              a.status === '進行中' && (a.requested_by === me.id || me.role === 'admin') ? (
                <Button kind="ghost" onClick={() => cancel.mutate(a.id)} busy={cancel.isPending}>
                  申請を取り消す
                </Button>
              ) : null
            }
          >
            <p className="muted small">
              申請：{a.requester}・{dateTime(a.requested_at)}
              {a.note ? `「${a.note}」` : ''}
            </p>
            <ol className="steps">
              {a.steps.map((s) => (
                <li key={s.id} className={`step step-${STEP_CLASS[s.status]}`}>
                  <div className="step-dot">{s.seq}</div>
                  <div className="step-body">
                    <div className="step-head">
                      <strong>{s.name}</strong>
                      <span className={`badge badge-${STEP_CLASS[s.status]}`}>{s.status === '却下' ? '差戻し' : s.status}</span>
                    </div>
                    <div>
                      {s.approver}
                      <span className="muted small">
                        （{s.approverDept}・{s.approverTitle}）
                      </span>
                    </div>
                    <div className="muted small">理由：{s.reason}</div>
                    {s.comment ? <div className="step-comment">「{s.comment}」</div> : null}
                    {s.decided_at ? <div className="muted small">{dateTime(s.decided_at)}</div> : null}
                  </div>
                </li>
              ))}
            </ol>
            {mine ? (
              <div className="decide">
                <Field label={`${mine.name}のコメント（差戻しは必須）`}>
                  <textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
                </Field>
                <div className="form-actions">
                  <Button kind="danger" onClick={() => decide.mutate({ id: a.id, decision: 'reject' })} busy={decide.isPending}>
                    差し戻す
                  </Button>
                  <Button kind="primary" onClick={() => decide.mutate({ id: a.id, decision: 'approve' })} busy={decide.isPending}>
                    承認する
                  </Button>
                </div>
              </div>
            ) : null}
          </Card>
        );
      })}
    </div>
  );
}

const PRINCIPAL_KIND = [
  ['user', '個人'],
  ['dept', '部署'],
  ['role', '役割'],
  ['all', '全社員']
] as const;
const ROLES = [
  ['legal', '法務担当'],
  ['manager', '管理職'],
  ['member', '一般社員'],
  ['auditor', '監査担当'],
  ['admin', 'システム管理者']
] as const;

function Access({ d }: { d: DocDetail }) {
  const lookup = useLookup();
  const toast = useToast();
  const refresh = useRefresh(d.id);
  const [editing, setEditing] = useState(false);
  const [grants, setGrants] = useState(d.permissions.grants.map((g) => ({ principal: g.principal, level: g.level })));
  const [kind, setKind] = useState<'user' | 'dept' | 'role' | 'all'>('user');
  const [who, setWho] = useState('');
  const [level, setLevel] = useState<Level>('read');
  const save = useMutation({
    mutationFn: (mode: 'inherit' | 'unique') => api(`/documents/${d.id}/permissions`, { method: 'PUT', body: { mode, grants: mode === 'unique' ? grants : [] } }),
    onSuccess: () => {
      toast('ok', 'アクセス権を保存しました（検索結果にもすぐ反映されます）');
      setEditing(false);
      refresh();
    },
    onError: (e) => toast('error', (e as Error).message)
  });
  const name = (p: string) => {
    if (p === 'all') return '全社員';
    const [k, v] = p.split(':');
    if (k === 'user') return lookup.data?.users.find((u) => u.id === Number(v))?.name ?? p;
    if (k === 'dept') return `${lookup.data?.departments.find((x) => x.id === Number(v))?.name ?? p}（部署）`;
    return ROLES.find((r) => r[0] === v)?.[1] ?? p;
  };
  const LV: Record<Level, string> = { read: '閲覧', edit: '編集', manage: 'フルコントロール' };
  const manage = d.level === 'manage';
  return (
    <div className="grid-2">
      <Card
        title="この文書にアクセスできる人"
        actions={
          manage && !editing ? (
            <Button onClick={() => setEditing(true)}>{d.permissions.mode === 'inherit' ? '個別の権限に切り替える' : '権限を編集'}</Button>
          ) : null
        }
        pad={false}
      >
        <div className="perm-mode">
          {d.permissions.mode === 'inherit' ? (
            <>
              ライブラリ「{d.library}」の権限を<strong>継承</strong>しています。
            </>
          ) : (
            <>
              <Lock size={14} /> この文書だけの<strong>個別の権限</strong>です{d.confidentiality === '機密' ? '（機密文書）' : ''}。
            </>
          )}
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>対象</th>
              <th>権限</th>
              {editing ? <th /> : null}
            </tr>
          </thead>
          <tbody>
            {(editing ? grants : d.permissions.grants).map((g) => (
              <tr key={g.principal}>
                <td>{name(g.principal)}</td>
                <td>
                  {editing ? (
                    <select value={g.level} onChange={(e) => setGrants(grants.map((x) => (x.principal === g.principal ? { ...x, level: e.target.value as Level } : x)))}>
                      {Object.entries(LV).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  ) : (
                    LV[g.level]
                  )}
                </td>
                {editing ? (
                  <td className="row-actions">
                    <button className="link danger" onClick={() => setGrants(grants.filter((x) => x.principal !== g.principal))}>
                      削除
                    </button>
                  </td>
                ) : null}
              </tr>
            ))}
            {d.permissions.approvers?.length ? (
              <tr className="muted-row">
                <td>承認ルートの承認者（{d.permissions.approvers.join('・')}）</td>
                <td>閲覧（承認のため）</td>
                {editing ? <td /> : null}
              </tr>
            ) : null}
            <tr className="muted-row">
              <td>システム管理者・監査担当</td>
              <td>常に閲覧可（管理者はフルコントロール）</td>
              {editing ? <td /> : null}
            </tr>
          </tbody>
        </table>
        {editing ? (
          <div className="perm-add">
            <select value={kind} onChange={(e) => (setKind(e.target.value as typeof kind), setWho(''))} aria-label="対象の種類">
              {PRINCIPAL_KIND.map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            {kind !== 'all' ? (
              <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="対象">
                <option value="">選んでください</option>
                {kind === 'user' ? lookup.data?.users.map((u) => <option key={u.id} value={u.id}>{`${u.name}（${u.department}）`}</option>) : null}
                {kind === 'dept' ? lookup.data?.departments.map((x) => <option key={x.id} value={x.id}>{x.name}</option>) : null}
                {kind === 'role' ? ROLES.map(([k, v]) => <option key={k} value={k}>{v}</option>) : null}
              </select>
            ) : null}
            <select value={level} onChange={(e) => setLevel(e.target.value as Level)} aria-label="権限">
              {Object.entries(LV).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <Button
              onClick={() => {
                const p = kind === 'all' ? 'all' : who ? `${kind}:${who}` : '';
                if (!p) return;
                setGrants([...grants.filter((g) => g.principal !== p), { principal: p, level }]);
              }}
            >
              追加
            </Button>
          </div>
        ) : null}
        {editing ? (
          <div className="form-actions pad">
            {d.permissions.mode === 'unique' && d.confidentiality !== '機密' ? (
              <Button kind="ghost" onClick={() => save.mutate('inherit')} busy={save.isPending}>
                ライブラリの権限の継承に戻す
              </Button>
            ) : null}
            <Button onClick={() => setEditing(false)}>キャンセル</Button>
            <Button kind="primary" onClick={() => save.mutate('unique')} busy={save.isPending}>
              個別の権限として保存
            </Button>
          </div>
        ) : null}
      </Card>
      <Card title="あなたの権限">
        <p>
          <strong>{d.permissions.me ? LV[d.permissions.me] : 'なし'}</strong>
        </p>
        <p className="muted small">権限は検索結果にも適用されます。閲覧権限のない文書は、検索エンジンの段階で結果から除かれます。</p>
      </Card>
    </div>
  );
}

function AuditTrail({ d }: { d: DocDetail }) {
  return (
    <Card title="この文書の操作履歴" pad={false}>
      <table className="table compact">
        <thead>
          <tr>
            <th>日時</th>
            <th>操作</th>
            <th>操作者</th>
            <th>内容</th>
          </tr>
        </thead>
        <tbody>
          {d.events.map((e) => (
            <tr key={e.id}>
              <td className="nowrap">{dateTime(e.at)}</td>
              <td>
                <span className={`act act-${e.action === 'アクセス拒否' ? 'deny' : 'n'}`}>{e.action}</span>
              </td>
              <td>{e.actor ?? 'システム'}</td>
              <td className="small">{describe(e.detail)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

export function describe(detail: Record<string, unknown>): string {
  const parts: string[] = [];
  if (detail.version) parts.push(`版 ${detail.version}`);
  if (detail.from) parts.push(`元の版 ${detail.from}`);
  if (detail.step) parts.push(String(detail.step));
  if (detail.comment) parts.push(`「${detail.comment}」`);
  if (detail.note) parts.push(`「${detail.note}」`);
  if (detail.reason) parts.push(`理由：${detail.reason}`);
  if (Array.isArray(detail.route)) parts.push(`ルート：${(detail.route as string[]).join(' → ')}`);
  if (detail.changes && typeof detail.changes === 'object') parts.push(`変更：${Object.keys(detail.changes as object).map((k) => META_LABEL[k] ?? k).join('、')}`);
  if (detail.mode) parts.push(detail.mode === 'unique' ? '個別の権限' : '継承');
  if (detail.need) parts.push(`必要な権限：${detail.need === 'read' ? '閲覧' : detail.need === 'edit' ? '編集' : 'フルコントロール'}`);
  if (detail.file && !detail.version) parts.push(String(detail.file));
  return parts.join('・');
}
