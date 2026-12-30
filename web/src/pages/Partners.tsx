import { useQuery } from '@tanstack/react-query';
import { FileText } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { dateTime, yen } from '../../../shared/format';
import { api } from '../api';
import { Card, ContractStatusBadge, DocStatusBadge, Empty, ErrorBox, Loading, PageHead, UrgencyBadge } from '../components/ui';
import type { ContractStatus, DocStatus, Urgency } from '../types';

interface Partner {
  id: number;
  name: string;
  kana: string;
  industry: string;
  address: string;
  contracts: number;
  active: number;
  activeAmount: number;
  nextEnd: string | null;
}

export function PartnersPage() {
  const q = useQuery({ queryKey: ['partners'], queryFn: () => api<Partner[]>('/partners') });
  const [filter, setFilter] = useState('');
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} />;
  const rows = q.data.filter((p) => !filter || p.name.includes(filter) || p.kana.includes(filter) || p.industry.includes(filter));
  return (
    <>
      <PageHead title="取引先" sub="契約の件数と金額は、あなたが閲覧できる契約だけを数えています。" />
      <Card pad={false}>
        <div className="toolbar">
          <input className="w-search" placeholder="名前・よみ・業種" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="取引先を絞り込み" />
          <span className="muted push">{rows.length} 社</span>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>取引先</th>
              <th>業種</th>
              <th className="num">契約</th>
              <th className="num">有効</th>
              <th className="num">有効な契約の金額</th>
              <th>次の満了</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id}>
                <td>
                  <Link to={`/partners/${p.id}`}>{p.name}</Link>
                  <div className="muted small">{p.address}</div>
                </td>
                <td>{p.industry}</td>
                <td className="num">{p.contracts}</td>
                <td className="num">{p.active}</td>
                <td className="num">{p.activeAmount ? yen(p.activeAmount) : '—'}</td>
                <td>{p.nextEnd ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}

interface PartnerDetail extends Omit<Partner, 'contracts'> {
  contracts: { id: number; number: string; title: string; status: ContractStatus; start_date: string; end_date: string | null; amount: number | null; department: string; urgency: Urgency }[];
  documents: { id: number; title: string; status: DocStatus; updated_at: string; type: string }[];
}

export function PartnerPage() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ['partner', id], queryFn: () => api<PartnerDetail>(`/partners/${id}`) });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} />;
  const p = q.data;
  return (
    <>
      <PageHead crumbs={<Link to="/partners">取引先</Link>} title={p.name} sub={`${p.industry}・${p.address}`} />
      <Card title="契約" pad={false}>
        {p.contracts.length === 0 ? (
          <Empty>閲覧できる契約はありません</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>契約</th>
                <th>部署</th>
                <th>期間</th>
                <th>期限</th>
                <th className="num">金額</th>
                <th>状態</th>
              </tr>
            </thead>
            <tbody>
              {p.contracts.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link to={`/contracts/${c.id}`}>{c.title}</Link>
                    <div className="muted small mono">{c.number}</div>
                  </td>
                  <td>{c.department}</td>
                  <td className="small nowrap">
                    {c.start_date} 〜 {c.end_date ?? ''}
                  </td>
                  <td>
                    <UrgencyBadge u={c.urgency} />
                  </td>
                  <td className="num">{yen(c.amount)}</td>
                  <td>
                    <ContractStatusBadge status={c.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Card title="関連文書" pad={false}>
        {p.documents.length === 0 ? (
          <Empty>閲覧できる文書はありません</Empty>
        ) : (
          <ul className="list">
            {p.documents.map((d) => (
              <li key={d.id}>
                <Link to={`/documents/${d.id}`}>
                  <FileText size={13} /> {d.title}
                </Link>
                <span className="muted small">
                  {d.type}・{dateTime(d.updated_at).slice(0, 10)} <DocStatusBadge status={d.status} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
