import { useQuery } from '@tanstack/react-query';
import { Plus, RefreshCw } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { yen } from '../../../shared/format';
import { api } from '../api';
import { Card, ContractStatusBadge, Empty, ErrorBox, Loading, PageHead, UrgencyBadge } from '../components/ui';
import { useLookup } from '../lookup';
import type { ContractRow } from '../types';

export function ContractsPage() {
  const [sp, setSp] = useSearchParams();
  const lookup = useLookup();
  const filters = { status: sp.get('status') ?? '', due: sp.get('due') ?? '', department: sp.get('department') ?? '', q: sp.get('q') ?? '', sort: sp.get('sort') ?? 'due' };
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    setSp(n, { replace: true });
  };
  const q = useQuery({ queryKey: ['contracts', filters], queryFn: () => api<{ today: string; counts: { total: number; active: number; critical: number; warning: number }; rows: ContractRow[] }>('/contracts', { query: filters }) });
  return (
    <>
      <PageHead
        title="契約"
        sub="期限は、自動更新の契約では「更新拒絶の通知期限」、それ以外は「満了日」を基準に表示します。"
        actions={
          <Link to="/contracts/new" className="btn btn-primary">
            <Plus size={16} /> 契約を登録
          </Link>
        }
      />
      {q.data ? (
        <div className="tiles small-tiles">
          <button className={`tile ${!filters.due && !filters.status ? 'tile-on' : ''}`} onClick={() => setSp({})}>
            <span className="tile-label">すべて</span>
            <span className="tile-value">{q.data.counts.total}</span>
          </button>
          <button className={`tile ${filters.status === '有効' ? 'tile-on' : ''}`} onClick={() => setSp({ status: '有効' })}>
            <span className="tile-label">有効</span>
            <span className="tile-value">{q.data.counts.active}</span>
          </button>
          <button className={`tile ${filters.due ? 'tile-on' : ''} ${q.data.counts.critical ? 'tile-alert' : ''}`} onClick={() => setSp({ due: '1' })}>
            <span className="tile-label">期限まで30日以内</span>
            <span className="tile-value">{q.data.counts.critical}</span>
          </button>
          <button className={`tile ${filters.due ? 'tile-on' : ''}`} onClick={() => setSp({ due: '1' })}>
            <span className="tile-label">31〜90日</span>
            <span className="tile-value">{q.data.counts.warning}</span>
          </button>
        </div>
      ) : null}
      <Card pad={false}>
        <div className="toolbar">
          <input className="w-search" placeholder="契約名・契約番号・相手先" value={filters.q} onChange={(e) => set('q', e.target.value)} aria-label="契約を絞り込み" />
          <select value={filters.status} onChange={(e) => set('status', e.target.value)} aria-label="状態">
            <option value="">すべての状態</option>
            {['下書き', '承認待ち', '有効', '満了', '解約'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <select value={filters.department} onChange={(e) => set('department', e.target.value)} aria-label="部署">
            <option value="">すべての部署</option>
            {lookup.data?.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <label className="check">
            <input type="checkbox" checked={Boolean(filters.due)} onChange={(e) => set('due', e.target.checked ? '1' : '')} /> 90日以内に期限
          </label>
          <select value={filters.sort} onChange={(e) => set('sort', e.target.value)} aria-label="並び順" className="push">
            <option value="due">期限の近い順</option>
            <option value="number">契約番号の新しい順</option>
            <option value="amount">金額の大きい順</option>
            <option value="updated">更新の新しい順</option>
          </select>
        </div>
        {q.isLoading ? (
          <Loading />
        ) : q.error ? (
          <ErrorBox error={q.error} />
        ) : q.data!.rows.length === 0 ? (
          <Empty>条件に合う契約はありません</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>契約</th>
                <th>相手先</th>
                <th>部署・担当</th>
                <th>期間</th>
                <th>期限</th>
                <th className="num">金額</th>
                <th>状態</th>
              </tr>
            </thead>
            <tbody>
              {q.data!.rows.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link to={`/contracts/${c.id}`}>{c.title}</Link>
                    <div className="muted small mono">
                      {c.number}・{c.type}
                    </div>
                  </td>
                  <td>
                    <Link to={`/partners/${c.partnerId}`} className="plain">
                      {c.partner}
                    </Link>
                  </td>
                  <td>
                    {c.department}
                    <div className="muted small">{c.owner}</div>
                  </td>
                  <td className="nowrap small">
                    {c.start_date.replaceAll('-', '/')} 〜 {c.end_date?.replaceAll('-', '/') ?? ''}
                    {c.auto_renew ? (
                      <div className="muted">
                        <RefreshCw size={11} /> 自動更新（{c.renewal_months}か月・通知 {c.notice_days}日前）
                      </div>
                    ) : null}
                  </td>
                  <td>
                    <UrgencyBadge u={c.urgency} />
                    {c.urgency.date && c.urgency.level !== 'none' ? <div className="muted small">{c.urgency.date.replaceAll('-', '/')}</div> : null}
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
    </>
  );
}
