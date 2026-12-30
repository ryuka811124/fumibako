import { useQuery } from '@tanstack/react-query';
import { FilePen, Lock } from 'lucide-react';
import { Link } from 'react-router';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { relTime, yen } from '../../../shared/format';
import { api } from '../api';
import { ChartTooltip, SERIES } from '../components/charts';
import { Card, DocStatusBadge, Empty, ErrorBox, Loading, PageHead, UrgencyBadge } from '../components/ui';
import { useMe } from '../session';
import type { DocStatus, Urgency } from '../types';

interface Dash {
  today: string;
  stats: { documents: number; inApproval: number; activeContracts: number; due30: number; due90: number; myPending: number };
  upcoming: { id: number; number: string; title: string; partner: string; end_date: string; amount: number | null; auto_renew: boolean; urgency: Urgency }[];
  months: { month: string; 自動更新: number; 期間満了: number }[];
  pending: { id: number; step: string; documentId: number; title: string; requester: string; requested_at: string }[];
  recent: { id: number; title: string; status: DocStatus; updated_at: string; type: string; version: string; modifiedBy: string | null }[];
  checkedOut: { id: number; title: string; checked_out_at: string }[];
  byType: { type: string; n: number }[];
}

export function DashboardPage() {
  const me = useMe();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Dash>('/dashboard') });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} />;
  const d = q.data;
  const tiles = [
    { label: '閲覧できる文書', value: d.stats.documents, unit: '件', to: '/libraries' },
    { label: '有効な契約', value: d.stats.activeContracts, unit: '件', to: '/contracts?status=有効' },
    { label: '期限まで30日以内', value: d.stats.due30, unit: '件', to: '/contracts?due=1', alert: d.stats.due30 > 0 },
    { label: '期限まで90日以内', value: d.stats.due90, unit: '件', to: '/contracts?due=1' },
    { label: '承認待ちの文書', value: d.stats.inApproval, unit: '件', to: '/search?q=状態:承認待ち' },
    { label: 'あなたの承認待ち', value: d.stats.myPending, unit: '件', to: '/approvals', alert: d.stats.myPending > 0 }
  ];
  return (
    <>
      <PageHead title={`おはようございます、${me.name.split(' ')[0]}さん`} sub={`${me.department}・${d.today.replaceAll('-', '/')} 時点`} />
      <div className="tiles">
        {tiles.map((t) => (
          <Link key={t.label} to={t.to} className={`tile ${t.alert ? 'tile-alert' : ''}`}>
            <span className="tile-label">{t.label}</span>
            <span className="tile-value">
              {t.value}
              <small>{t.unit}</small>
            </span>
          </Link>
        ))}
      </div>
      <div className="grid-2">
        <Card title="期限が近い契約（90日以内）" actions={<Link to="/contracts?due=1">すべて表示</Link>} pad={false}>
          {d.upcoming.length === 0 ? (
            <Empty>90日以内に期限が来る契約はありません</Empty>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>契約</th>
                  <th>相手先</th>
                  <th>期限</th>
                  <th className="num">金額</th>
                </tr>
              </thead>
              <tbody>
                {d.upcoming.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link to={`/contracts/${c.id}`}>{c.title}</Link>
                      <div className="muted small">{c.number}</div>
                    </td>
                    <td>{c.partner}</td>
                    <td>
                      <UrgencyBadge u={c.urgency} />
                      <div className="muted small">{c.urgency.date?.replaceAll('-', '/')}</div>
                    </td>
                    <td className="num">{yen(c.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <div className="stack">
          <Card title="あなたの承認待ち" actions={<Link to="/approvals">承認一覧</Link>} pad={false}>
            {d.pending.length === 0 ? (
              <Empty>承認待ちはありません</Empty>
            ) : (
              <ul className="list">
                {d.pending.map((p) => (
                  <li key={p.id}>
                    <Link to={`/documents/${p.documentId}?tab=approval`}>{p.title}</Link>
                    <span className="muted small">
                      {p.step}・{p.requester}・{relTime(p.requested_at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {d.checkedOut.length ? (
            <Card title="チェックアウト中の文書" pad={false}>
              <ul className="list">
                {d.checkedOut.map((c) => (
                  <li key={c.id}>
                    <Link to={`/documents/${c.id}`}>
                      <Lock size={13} /> {c.title}
                    </Link>
                    <span className="muted small">{relTime(c.checked_out_at)}から</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
          <Card title="最近更新された文書" pad={false}>
            <ul className="list">
              {d.recent.map((r) => (
                <li key={r.id}>
                  <Link to={`/documents/${r.id}`}>
                    <FilePen size={13} /> {r.title}
                  </Link>
                  <span className="muted small">
                    版 {r.version}・{r.modifiedBy}・{relTime(r.updated_at)} <DocStatusBadge status={r.status} />
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
      <div className="grid-2">
        <Card title="今後12か月に期間が終わる契約">
          <div className="chart" role="img" aria-label="月ごとの契約の終了件数（自動更新と期間満了）">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={d.months.map((m) => ({ ...m, label: `${Number(m.month.slice(5))}月` }))} margin={{ top: 8, right: 8, bottom: 0, left: -18 }} barCategoryGap="28%">
                <CartesianGrid vertical={false} stroke="var(--grid)" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: 'var(--text-2)', fontSize: 12 }} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: 'var(--text-2)', fontSize: 12 }} />
                <Tooltip content={<ChartTooltip unit="件" />} cursor={{ fill: 'var(--hover)' }} />
                <Legend iconType="square" wrapperStyle={{ fontSize: 12, color: 'var(--text-2)' }} />
                <Bar dataKey="期間満了" stackId="a" fill={SERIES[1]} stroke="var(--surface)" strokeWidth={2} />
                <Bar dataKey="自動更新" stackId="a" fill={SERIES[0]} radius={[4, 4, 0, 0]} stroke="var(--surface)" strokeWidth={2} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title="種別ごとの文書数">
          <div className="chart" role="img" aria-label="文書種別ごとの件数">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={d.byType} layout="vertical" margin={{ top: 0, right: 36, bottom: 0, left: 8 }} barCategoryGap="22%">
                <XAxis type="number" hide />
                <YAxis type="category" dataKey="type" width={104} interval={0} tickLine={false} axisLine={false} tick={{ fill: 'var(--text-2)', fontSize: 12 }} />
                <Tooltip content={<ChartTooltip unit="件" />} cursor={{ fill: 'var(--hover)' }} />
                <Bar dataKey="n" name="文書数" fill={SERIES[0]} radius={[0, 4, 4, 0]} label={{ position: 'right', fill: 'var(--text-2)', fontSize: 12 }} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>
    </>
  );
}
