import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { diffDays } from '../../../shared/dates';
import { dateTime, yen } from '../../../shared/format';
import { api } from '../api';
import { Button, Card, ContractStatusBadge, DocStatusBadge, Empty, ErrorBox, Field, Loading, Modal, PageHead, UrgencyBadge } from '../components/ui';
import { useLookup } from '../lookup';
import { useToast } from '../toast';
import type { AuditEvent, ContractStatus, DocStatus, Urgency } from '../types';

interface Detail {
  id: number;
  number: string;
  title: string;
  status: ContractStatus;
  start_date: string;
  end_date: string | null;
  amount: number | null;
  auto_renew: boolean;
  renewal_months: number | null;
  notice_days: number | null;
  signed_on: string | null;
  notes: string;
  owner_id: number;
  partner: string;
  partnerId: number;
  department: string;
  owner: string;
  ownerManager: string | null;
  type: string;
  canEdit: boolean;
  today: string;
  urgency: Urgency;
  noticeBy: string | null;
  documents: { id: number; title: string; status: DocStatus; type: string; version: string; updated_at: string; confidentiality: string }[];
  alerts: { kind: 'end' | 'notice'; threshold: number; target_date: string; sent_at: string }[];
  events: AuditEvent[];
}

export function ContractDetailPage() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ['contract', id], queryFn: () => api<Detail>(`/contracts/${id}`) });
  const [dialog, setDialog] = useState<'edit' | 'renew' | 'terminate' | null>(null);
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} />;
  const c = q.data;
  return (
    <>
      <PageHead
        crumbs={<Link to="/contracts">契約</Link>}
        title={c.title}
        sub={
          <span className="head-badges">
            <span className="mono">{c.number}</span>
            <ContractStatusBadge status={c.status} />
            {c.status === '有効' ? <UrgencyBadge u={c.urgency} /> : null}
          </span>
        }
        actions={
          c.canEdit && c.status !== '解約' ? (
            <>
              {c.status !== '満了' ? <Button onClick={() => setDialog('edit')}>条件を変更</Button> : null}
              {c.status === '有効' ? <Button onClick={() => setDialog('renew')}>更新を記録</Button> : null}
              {c.status === '有効' ? (
                <Button kind="danger" onClick={() => setDialog('terminate')}>
                  解約を記録
                </Button>
              ) : null}
            </>
          ) : null
        }
      />
      <Timeline c={c} />
      <div className="grid-2">
        <Card title="契約条件">
          <dl className="meta">
            <dt>相手先</dt>
            <dd>
              <Link to={`/partners/${c.partnerId}`}>{c.partner}</Link>
            </dd>
            <dt>種別</dt>
            <dd>{c.type}</dd>
            <dt>部署・担当</dt>
            <dd>
              {c.department}・{c.owner}
              {c.ownerManager ? <span className="muted small">（上長 {c.ownerManager}）</span> : null}
            </dd>
            <dt>契約期間</dt>
            <dd>
              {c.start_date} 〜 {c.end_date ?? '定めなし'}
            </dd>
            <dt>自動更新</dt>
            <dd>
              {c.auto_renew ? (
                <>
                  <RefreshCw size={13} /> あり（{c.renewal_months}か月ごと）
                </>
              ) : (
                'なし'
              )}
            </dd>
            <dt>更新拒絶の通知期限</dt>
            <dd>{c.noticeBy ? `${c.noticeBy}（満了の${c.notice_days}日前）` : c.notice_days ? `満了の${c.notice_days}日前` : '—'}</dd>
            <dt>契約金額</dt>
            <dd>{yen(c.amount)}</dd>
            <dt>締結日</dt>
            <dd>{c.signed_on ?? '—'}</dd>
            {c.notes ? (
              <>
                <dt>メモ</dt>
                <dd>{c.notes}</dd>
              </>
            ) : null}
          </dl>
        </Card>
        <div className="stack">
          <Card title="関連文書" pad={false}>
            {c.documents.length === 0 ? (
              <Empty>閲覧できる文書はありません</Empty>
            ) : (
              <ul className="list">
                {c.documents.map((d) => (
                  <li key={d.id}>
                    <Link to={`/documents/${d.id}`}>
                      <FileText size={13} /> {d.title}
                    </Link>
                    <span className="muted small">
                      {d.type}・版 {d.version} <DocStatusBadge status={d.status} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="期限通知の履歴" pad={false}>
            {c.alerts.length === 0 ? (
              <Empty>まだ通知していません</Empty>
            ) : (
              <table className="table compact">
                <thead>
                  <tr>
                    <th>送信</th>
                    <th>対象</th>
                    <th>しきい値</th>
                  </tr>
                </thead>
                <tbody>
                  {c.alerts.map((a) => (
                    <tr key={`${a.kind}${a.threshold}${a.target_date}`}>
                      <td className="nowrap">{dateTime(a.sent_at)}</td>
                      <td>
                        {a.kind === 'notice' ? '更新拒絶の期限' : '満了日'}（{a.target_date}）
                      </td>
                      <td>{a.threshold}日前</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      </div>
      <Card title="契約の操作履歴" pad={false}>
        <table className="table compact">
          <tbody>
            {c.events.map((e) => (
              <tr key={e.id}>
                <td className="nowrap">{dateTime(e.at)}</td>
                <td>{e.action}</td>
                <td>{e.actor ?? 'システム（自動フロー）'}</td>
                <td className="small muted">{summarize(e.detail)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      {dialog === 'edit' ? <EditDialog c={c} onClose={() => setDialog(null)} /> : null}
      {dialog === 'renew' ? <RenewDialog c={c} onClose={() => setDialog(null)} /> : null}
      {dialog === 'terminate' ? <TerminateDialog c={c} onClose={() => setDialog(null)} /> : null}
    </>
  );
}

function summarize(d: Record<string, unknown>) {
  const parts: string[] = [];
  if (d.newEndDate) parts.push(`終了日 → ${d.newEndDate}`);
  if (d.on) parts.push(`解約日 ${d.on}`);
  if (d.reason) parts.push(`理由：${d.reason}`);
  if (d.changes && typeof d.changes === 'object') parts.push(`変更：${Object.keys(d.changes).join('、')}`);
  if (d.note) parts.push(String(d.note));
  return parts.join('・');
}

/** Start, notice deadline, end and today on one line. */
function Timeline({ c }: { c: Detail }) {
  if (!c.end_date) return null;
  const total = Math.max(1, diffDays(c.start_date, c.end_date));
  const pos = (d: string) => `${Math.min(100, Math.max(0, (diffDays(c.start_date, d) / total) * 100))}%`;
  return (
    <Card className="timeline-card">
      <div className="timeline" role="img" aria-label={`契約期間 ${c.start_date} から ${c.end_date}、今日は ${c.today}`}>
        <div className="tl-bar" />
        <div className="tl-mark tl-start" style={{ left: '0%' }}>
          <span>開始</span>
          {c.start_date}
        </div>
        {c.noticeBy ? (
          <div className="tl-mark tl-notice" style={{ left: pos(c.noticeBy) }}>
            <span>更新拒絶の期限</span>
            {c.noticeBy}
          </div>
        ) : null}
        <div className="tl-mark tl-end" style={{ left: '100%' }}>
          <span>{c.status === '解約' ? '解約日' : '満了'}</span>
          {c.end_date}
        </div>
        {c.today >= c.start_date && c.today <= c.end_date ? (
          <div className="tl-today" style={{ left: pos(c.today) }}>
            <span>今日</span>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

function useRefresh(id: number) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['contract', String(id)] });
    void qc.invalidateQueries({ queryKey: ['contracts'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
}

function EditDialog({ c, onClose }: { c: Detail; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefresh(c.id);
  const lookup = useLookup();
  const [f, setF] = useState({ title: c.title, ownerId: c.owner_id, startDate: c.start_date, endDate: c.end_date ?? '', amount: c.amount === null ? '' : String(c.amount), autoRenew: c.auto_renew, renewalMonths: String(c.renewal_months ?? 12), noticeDays: c.notice_days ? String(c.notice_days) : '', notes: c.notes });
  const m = useMutation({
    mutationFn: () =>
      api(`/contracts/${c.id}`, {
        method: 'PATCH',
        body: { title: f.title, ownerId: Number(f.ownerId), startDate: f.startDate, endDate: f.endDate || null, amount: f.amount ? Number(f.amount) : null, autoRenew: f.autoRenew, renewalMonths: f.autoRenew ? Number(f.renewalMonths) : null, noticeDays: f.noticeDays ? Number(f.noticeDays) : null, notes: f.notes }
      }),
    onSuccess: () => {
      toast('ok', '契約条件を変更しました');
      refresh();
      onClose();
    },
    onError: (e) => toast('error', (e as Error).message)
  });
  return (
    <Modal
      title="契約条件を変更"
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose}>キャンセル</Button>
          <Button kind="primary" onClick={() => m.mutate()} busy={m.isPending}>
            保存
          </Button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="契約名">
          <input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        </Field>
        <Field label="担当者">
          <select value={f.ownerId} onChange={(e) => setF({ ...f, ownerId: Number(e.target.value) })}>
            {lookup.data?.users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}（{u.department}）
              </option>
            ))}
          </select>
        </Field>
        <Field label="開始日">
          <input type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} />
        </Field>
        <Field label="終了日">
          <input type="date" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} />
        </Field>
        <Field label="契約金額（円）">
          <input inputMode="numeric" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
        </Field>
        <Field label="更新拒絶の通知期限（日前）">
          <input inputMode="numeric" value={f.noticeDays} onChange={(e) => setF({ ...f, noticeDays: e.target.value })} />
        </Field>
        <label className="check">
          <input type="checkbox" checked={f.autoRenew} onChange={(e) => setF({ ...f, autoRenew: e.target.checked })} /> 自動更新あり
        </label>
        {f.autoRenew ? (
          <Field label="更新期間（か月）">
            <input inputMode="numeric" value={f.renewalMonths} onChange={(e) => setF({ ...f, renewalMonths: e.target.value })} />
          </Field>
        ) : null}
        <Field label="メモ">
          <input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

function RenewDialog({ c, onClose }: { c: Detail; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefresh(c.id);
  const [endDate, setEnd] = useState('');
  const [note, setNote] = useState('');
  const m = useMutation({
    mutationFn: () => api(`/contracts/${c.id}/renew`, { body: { endDate, note } }),
    onSuccess: () => {
      toast('ok', '更新を記録しました。新しい終了日に向けて期限通知をやり直します');
      refresh();
      onClose();
    },
    onError: (e) => toast('error', (e as Error).message)
  });
  return (
    <Modal
      title="契約の更新を記録"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>キャンセル</Button>
          <Button kind="primary" onClick={() => m.mutate()} busy={m.isPending}>
            記録する
          </Button>
        </>
      }
    >
      <p className="muted">更新の合意（覚書など）を結んだときに、新しい終了日を記録します。</p>
      <Field label="新しい終了日">
        <input type="date" value={endDate} onChange={(e) => setEnd(e.target.value)} />
      </Field>
      <Field label="メモ">
        <input value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Modal>
  );
}

function TerminateDialog({ c, onClose }: { c: Detail; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefresh(c.id);
  const [on, setOn] = useState(c.end_date ?? '');
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: () => api(`/contracts/${c.id}/terminate`, { body: { on, reason } }),
    onSuccess: () => {
      toast('ok', '解約を記録しました');
      refresh();
      onClose();
    },
    onError: (e) => toast('error', (e as Error).message)
  });
  return (
    <Modal
      title="解約を記録"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>キャンセル</Button>
          <Button kind="danger" onClick={() => m.mutate()} busy={m.isPending}>
            解約を記録
          </Button>
        </>
      }
    >
      <Field label="解約日（契約の終了日）">
        <input type="date" value={on} onChange={(e) => setOn(e.target.value)} />
      </Field>
      <Field label="理由">
        <textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Modal>
  );
}
