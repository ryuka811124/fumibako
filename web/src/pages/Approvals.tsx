import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { dateTime, relTime, yen } from '../../../shared/format';
import { api } from '../api';
import { Card, ConfBadge, Empty, ErrorBox, Loading, PageHead } from '../components/ui';

interface Row {
  id: number;
  stepId: number;
  step: string;
  reason: string;
  stepStatus: string;
  decided_at: string | null;
  comment: string;
  status: string;
  requested_at: string;
  note: string;
  documentId: number;
  title: string;
  confidentiality: string;
  type: string;
  requester: string;
  version: string;
  amount: number | null;
  contractNumber: string | null;
}

interface Mine {
  id: number;
  status: string;
  requested_at: string;
  decided_at: string | null;
  documentId: number;
  title: string;
  version: string;
  steps: { seq: number; name: string; status: string; approver: string }[];
}

export function ApprovalsPage() {
  const q = useQuery({ queryKey: ['approvals'], queryFn: () => api<{ pending: Row[]; decided: Row[]; mine: Mine[] }>('/approvals') });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} />;
  const { pending, decided, mine } = q.data;
  return (
    <>
      <PageHead title="承認" sub="承認ルートは申請の時点で、文書の種別・機密区分・契約金額から自動で決まります。" />
      <Card title={`あなたの承認待ち（${pending.length}件）`} pad={false}>
        {pending.length === 0 ? (
          <Empty>承認待ちはありません</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>文書</th>
                <th>段階</th>
                <th>申請者</th>
                <th className="num">契約金額</th>
                <th>申請日時</th>
              </tr>
            </thead>
            <tbody>
              {pending.map((r) => (
                <tr key={r.stepId}>
                  <td>
                    <Link to={`/documents/${r.documentId}?tab=approval`}>{r.title}</Link> {r.confidentiality === '機密' ? <ConfBadge value="機密" /> : null}
                    <div className="muted small">
                      {r.type}・版 {r.version}
                      {r.contractNumber ? `・${r.contractNumber}` : ''}
                    </div>
                    {r.note ? <div className="small">「{r.note}」</div> : null}
                  </td>
                  <td>
                    <strong>{r.step}</strong>
                    <div className="muted small">{r.reason}</div>
                  </td>
                  <td>{r.requester}</td>
                  <td className="num">{yen(r.amount)}</td>
                  <td className="nowrap">
                    {dateTime(r.requested_at)}
                    <div className="muted small">{relTime(r.requested_at)}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <div className="grid-2">
        <Card title="あなたの申請" pad={false}>
          {mine.length === 0 ? (
            <Empty>申請はありません</Empty>
          ) : (
            <ul className="list">
              {mine.map((m) => (
                <li key={m.id}>
                  <Link to={`/documents/${m.documentId}?tab=approval`}>
                    {m.title}（版 {m.version}）
                  </Link>
                  <span className="route">
                    {m.steps.map((s) => (
                      <span key={s.seq} className={`route-step rs-${s.status}`}>
                        {s.name}：{s.approver}
                      </span>
                    ))}
                  </span>
                  <span className="muted small">
                    {m.status === '却下' ? '差戻し' : m.status}・{relTime(m.requested_at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="最近あなたが判断したもの" pad={false}>
          {decided.length === 0 ? (
            <Empty>まだありません</Empty>
          ) : (
            <ul className="list">
              {decided.map((r) => (
                <li key={r.stepId}>
                  <Link to={`/documents/${r.documentId}?tab=approval`}>{r.title}</Link>
                  <span className="muted small">
                    {r.step}・{r.stepStatus === '却下' ? '差戻し' : '承認'}・{r.decided_at ? relTime(r.decided_at) : ''}
                    {r.comment ? `「${r.comment}」` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
