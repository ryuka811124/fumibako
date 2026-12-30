import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, ChevronDown, ChevronRight, Play } from 'lucide-react';
import { useState } from 'react';
import { dateTime } from '../../../shared/format';
import { api } from '../api';
import { Button, Card, ErrorBox, Loading, PageHead } from '../components/ui';
import { useMe } from '../session';
import { useToast } from '../toast';

interface Run {
  id: number;
  flow: string;
  trigger: string;
  status: '実行中' | '成功' | '一部失敗' | '失敗';
  summary: string;
  started_at: string;
  finished_at: string | null;
  startedBy: string | null;
  steps: { seq: number; name: string; status: string; detail: string; ms: number }[];
}

const FLOWS = [
  { name: '契約期限アラート', when: '毎日', what: '満了日を過ぎた契約を自動更新または満了にし、期限が近い契約の担当者（30日以内は上長にも）へ通知します。同じ期限・しきい値の通知は一度だけです。' },
  { name: '承認ルートの決定', when: '承認の申請時', what: '文書の種別・機密区分・契約金額から承認者を決め、最初の承認者に通知します。' },
  { name: '保存期間の見直し', when: '毎週月曜', what: '保存期限を過ぎた文書を一覧にして法務担当へ通知します。自動では削除しません。' },
  { name: '検索インデックスの再構築', when: '手動', what: 'すべての文書の本文・権限・メタデータを検索エンジンに登録し直します。' }
];

export function FlowsPage() {
  const me = useMe();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['flows'], queryFn: () => api<{ dailyAt: string; runs: Run[] }>('/flows') });
  const [open, setOpen] = useState<number | null>(null);
  const run = useMutation({
    mutationFn: (flow: string) => api<{ runId: number; status: string; summary: string }>('/flows/run', { body: { flow } }),
    onSuccess: (r) => {
      toast(r.status === '失敗' ? 'error' : 'ok', `${r.status}：${r.summary}`);
      setOpen(r.runId);
      void qc.invalidateQueries({ queryKey: ['flows'] });
      void qc.invalidateQueries({ queryKey: ['me'] });
    },
    onError: (e) => toast('error', (e as Error).message)
  });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} />;
  const canRun = me.role === 'admin' || me.role === 'legal';
  return (
    <>
      <PageHead title="自動フロー" sub={`定期実行は毎日 ${q.data.dailyAt}（日本時間）。各実行の手順と結果がここに残ります。`} />
      <div className="flow-grid">
        {FLOWS.map((f) => (
          <div key={f.name} className="flow-card">
            <div className="flow-head">
              <strong>{f.name}</strong>
              <span className="pill">
                <CalendarClock size={12} /> {f.when}
              </span>
            </div>
            <p className="small">{f.what}</p>
            {canRun && f.name !== '承認ルートの決定' ? (
              <Button onClick={() => run.mutate(f.name)} busy={run.isPending && run.variables === f.name}>
                <Play size={15} /> 今すぐ実行
              </Button>
            ) : null}
          </div>
        ))}
      </div>
      <Card title="実行履歴" pad={false}>
        <table className="table">
          <thead>
            <tr>
              <th />
              <th>開始</th>
              <th>フロー</th>
              <th>きっかけ</th>
              <th>結果</th>
              <th>概要</th>
            </tr>
          </thead>
          <tbody>
            {q.data.runs.map((r) => (
              <FlowRow key={r.id} r={r} open={open === r.id} onToggle={() => setOpen(open === r.id ? null : r.id)} />
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}

function FlowRow({ r, open, onToggle }: { r: Run; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr className={open ? 'current' : ''}>
        <td>
          <button className="icon-btn" onClick={onToggle} aria-expanded={open} aria-label="手順を表示">
            {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </button>
        </td>
        <td className="nowrap">{dateTime(r.started_at)}</td>
        <td>{r.flow}</td>
        <td>
          {r.trigger}
          {r.startedBy ? <div className="muted small">{r.startedBy}</div> : null}
        </td>
        <td>
          <span className={`badge badge-${r.status === '成功' ? 'ok' : r.status === '失敗' ? 'rejected' : 'pending'}`}>{r.status}</span>
        </td>
        <td>{r.summary}</td>
      </tr>
      {open ? (
        <tr className="ver-meta">
          <td />
          <td colSpan={5}>
            <ol className="flow-steps">
              {r.steps.map((s) => (
                <li key={s.seq} className={`fs fs-${s.status}`}>
                  <span className="fs-name">
                    {s.seq}. {s.name}
                  </span>
                  <span className="fs-status">{s.status}</span>
                  <span className="fs-detail">{s.detail}</span>
                  <span className="muted small">{s.ms} ms</span>
                </li>
              ))}
            </ol>
          </td>
        </tr>
      ) : null}
    </>
  );
}
