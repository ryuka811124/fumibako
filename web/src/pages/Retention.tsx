import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api';
import { Button, Card, Empty, ErrorBox, Loading, PageHead, useConfirm } from '../components/ui';
import { useMe } from '../session';
import { useToast } from '../toast';

interface Row {
  id: number;
  title: string;
  type: string;
  label: string;
  department: string;
  createdOn: string;
  contractNumber: string | null;
  contractEnd: string | null;
  legalHold: boolean;
  state: 'retained' | 'held' | 'due';
  until: string | null;
  action: 'review' | 'delete' | null;
}

interface Data {
  today: string;
  labels: { id: number; name: string; basis: string; years: number; action: string; types: string[]; count: number }[];
  due: Row[];
  held: Row[];
  soon: Row[];
}

export function RetentionPage() {
  const me = useMe();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['retention'], queryFn: () => api<Data>('/retention') });
  const [ask, confirmDialog] = useConfirm();
  const dispose = useMutation({
    mutationFn: (id: number) => api(`/retention/${id}/dispose`, { body: { reason: '保存期間満了' } }),
    onSuccess: () => {
      toast('ok', 'ごみ箱に移しました（操作は監査ログに残ります）');
      void qc.invalidateQueries({ queryKey: ['retention'] });
    },
    onError: (e) => toast('error', (e as Error).message)
  });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} />;
  const d = q.data;
  const canDispose = me.role === 'legal' || me.role === 'admin';
  const table = (rows: Row[], actions: boolean) => (
    <table className="table">
      <thead>
        <tr>
          <th>文書</th>
          <th>保存ラベル</th>
          <th>起算</th>
          <th>保存期限</th>
          {actions ? <th /> : null}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <td>
              <Link to={`/documents/${r.id}`}>{r.title}</Link>
              <div className="muted small">
                {r.type}・{r.department}
              </div>
            </td>
            <td>{r.label}</td>
            <td className="small">{r.contractEnd ? `契約終了 ${r.contractEnd}` : `作成 ${r.createdOn}`}</td>
            <td>{r.until ?? '—'}</td>
            {actions ? (
              <td className="row-actions">
                {canDispose ? (
                  <Button kind={r.action === 'delete' ? 'danger' : 'secondary'} onClick={() => ask(`「${r.title}」を廃棄します。文書はごみ箱へ移り、操作は監査ログに残ります。`, '廃棄する', () => dispose.mutate(r.id), true)} busy={dispose.isPending && dispose.variables === r.id}>
                    {r.action === 'delete' ? '廃棄する' : '見直して廃棄'}
                  </Button>
                ) : (
                  <span className="muted small">{r.action === 'delete' ? '廃棄対象' : '見直し対象'}</span>
                )}
              </td>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <>
      {confirmDialog}
      <PageHead title="保存期間" sub="文書種別ごとの保存ラベルで保存期限を決めます。リーガルホールド中の文書は期限が過ぎても廃棄できません。" />
      <div className="label-grid">
        {d.labels.map((l) => (
          <div key={l.id} className="label-card">
            <strong>{l.name}</strong>
            <span className="small">
              {l.basis === 'created' ? '作成日から' : '契約の終了日から'}
              {l.years}年・期限後は{l.action === 'delete' ? '廃棄' : '見直し'}
            </span>
            <span className="muted small">{l.types.join('、')}</span>
            <span className="label-count">{l.count} 件</span>
          </div>
        ))}
      </div>
      <Card title={`保存期限を過ぎた文書（${d.due.length}件）`} pad={false}>
        {d.due.length ? table(d.due, true) : <Empty>ありません</Empty>}
      </Card>
      <div className="grid-2">
        <Card title={`リーガルホールド中（${d.held.length}件）`} pad={false}>
          {d.held.length ? table(d.held, false) : <Empty>ありません</Empty>}
        </Card>
        <Card title={`180日以内に保存期限（${d.soon.length}件）`} pad={false}>
          {d.soon.length ? table(d.soon, false) : <Empty>ありません</Empty>}
        </Card>
      </div>
    </>
  );
}
