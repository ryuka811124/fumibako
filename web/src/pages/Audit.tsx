import { useMutation, useQuery } from '@tanstack/react-query';
import { Download, ShieldCheck, ShieldX } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { addDays } from '../../../shared/dates';
import { dateTime } from '../../../shared/format';
import { api, qs } from '../api';
import { ChartTooltip, SERIES } from '../components/charts';
import { Button, Card, Empty, ErrorBox, Loading, PageHead, Pager, Tabs } from '../components/ui';
import { useLookup } from '../lookup';
import { useMe } from '../session';
import { describe } from './Document';

interface Row {
  id: string;
  at: string;
  action: string;
  object_type: string;
  object_id: number | null;
  object_label: string;
  detail: Record<string, unknown>;
  hash: string;
  actor: string | null;
  department: string | null;
}

interface Report {
  perDay: { day: string; n: number }[];
  byAction: { action: string; n: number }[];
  byActor: { actor: string; department: string; n: number }[];
  denied: { id: string; at: string; object_label: string; actor: string }[];
  confidential: { id: string; at: string; action: string; object_id: number; object_label: string; actor: string }[];
  failedLogins: number;
}

const OBJ: Record<string, string> = { document: '文書', contract: '契約', partner: '取引先', user: 'ユーザー', settings: '設定', flow: 'フロー' };

export function AuditPage() {
  const me = useMe();
  const [tab, setTab] = useState<'report' | 'log'>('report');
  const [from, setFrom] = useState(addDays(me.today, -29));
  const [to, setTo] = useState(me.today);
  return (
    <>
      <PageHead
        title="監査レポート"
        sub="操作の記録は追記のみで、変更・削除できません。各記録は直前の記録のハッシュを含み、改ざんがあれば検証で分かります。"
        actions={<VerifyButton />}
      />
      <div className="toolbar card-like">
        <label className="small">
          期間
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="開始日" />
        </label>
        <span>〜</span>
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="終了日" />
        <div className="push">
          <Tabs
            value={tab}
            onChange={setTab}
            items={[
              { id: 'report', label: '集計' },
              { id: 'log', label: '操作ログ' }
            ]}
          />
        </div>
      </div>
      {tab === 'report' ? <ReportView from={from} to={to} /> : <LogView from={from} to={to} />}
    </>
  );
}

function VerifyButton() {
  const v = useMutation({ mutationFn: () => api<{ ok: boolean; checked: number; brokenAt: string | null; reason: string | null }>('/audit/verify', { body: {} }) });
  return (
    <div className="verify">
      {v.data ? (
        v.data.ok ? (
          <span className="verify-ok">
            <ShieldCheck size={17} /> {v.data.checked.toLocaleString()} 件の記録を検証：改ざんなし
          </span>
        ) : (
          <span className="verify-ng">
            <ShieldX size={17} /> 記録 #{v.data.brokenAt} で不一致：{v.data.reason}
          </span>
        )
      ) : null}
      <Button onClick={() => v.mutate()} busy={v.isPending}>
        <ShieldCheck size={16} /> 改ざんを検証
      </Button>
    </div>
  );
}

function ReportView({ from, to }: { from: string; to: string }) {
  const q = useQuery({ queryKey: ['audit-report', from, to], queryFn: () => api<Report>('/audit/report', { query: { from, to } }) });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} />;
  const r = q.data;
  const total = r.byAction.reduce((s, a) => s + a.n, 0);
  // every day of the period, also the quiet ones
  const days: { day: string; label: string; n: number }[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push({ day: d, label: `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`, n: r.perDay.find((x) => x.day === d)?.n ?? 0 });
  return (
    <>
      <div className="tiles">
        <div className="tile">
          <span className="tile-label">操作の記録</span>
          <span className="tile-value">
            {total.toLocaleString()}
            <small>件</small>
          </span>
        </div>
        <div className={`tile ${r.denied.length ? 'tile-alert' : ''}`}>
          <span className="tile-label">アクセス拒否</span>
          <span className="tile-value">
            {r.denied.length}
            <small>件</small>
          </span>
        </div>
        <div className="tile">
          <span className="tile-label">機密文書の閲覧・ダウンロード</span>
          <span className="tile-value">
            {r.confidential.length}
            <small>件</small>
          </span>
        </div>
        <div className={`tile ${r.failedLogins ? 'tile-alert' : ''}`}>
          <span className="tile-label">ログイン失敗</span>
          <span className="tile-value">
            {r.failedLogins}
            <small>件</small>
          </span>
        </div>
      </div>
      <Card title="日ごとの操作件数">
        <div className="chart" role="img" aria-label="日ごとの操作件数">
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={days} margin={{ top: 8, right: 8, bottom: 0, left: -18 }} barCategoryGap="18%">
              <CartesianGrid vertical={false} stroke="var(--grid)" />
              <XAxis dataKey="label" tickLine={false} axisLine={false} interval={Math.max(0, Math.floor(days.length / 10) - 1)} tick={{ fill: 'var(--text-2)', fontSize: 12 }} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: 'var(--text-2)', fontSize: 12 }} />
              <Tooltip content={<ChartTooltip unit="件" />} cursor={{ fill: 'var(--hover)' }} />
              <Bar dataKey="n" name="操作" fill={SERIES[0]} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
      <div className="grid-2">
        <Card title="操作の種類" pad={false}>
          <table className="table compact">
            <tbody>
              {r.byAction.map((a) => (
                <tr key={a.action}>
                  <td>{a.action}</td>
                  <td className="bar-cell">
                    <span className="inline-bar" style={{ width: `${(a.n / r.byAction[0].n) * 100}%` }} />
                  </td>
                  <td className="num">{a.n.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card title="操作の多い人（上位10名）" pad={false}>
          <table className="table compact">
            <tbody>
              {r.byActor.map((a) => (
                <tr key={a.actor}>
                  <td>
                    {a.actor}
                    <span className="muted small">（{a.department}）</span>
                  </td>
                  <td className="num">{a.n.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
      <div className="grid-2">
        <Card title="アクセス拒否" pad={false}>
          {r.denied.length === 0 ? (
            <Empty>この期間にはありません</Empty>
          ) : (
            <table className="table compact">
              <tbody>
                {r.denied.map((d) => (
                  <tr key={d.id}>
                    <td className="nowrap">{dateTime(d.at)}</td>
                    <td>{d.actor}</td>
                    <td>{d.object_label}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="機密文書の閲覧・ダウンロード" pad={false}>
          {r.confidential.length === 0 ? (
            <Empty>この期間にはありません</Empty>
          ) : (
            <table className="table compact">
              <tbody>
                {r.confidential.map((d) => (
                  <tr key={d.id}>
                    <td className="nowrap">{dateTime(d.at)}</td>
                    <td className="nowrap">{d.actor}</td>
                    <td className="nowrap">{d.action}</td>
                    <td>
                      <Link to={`/documents/${d.object_id}?tab=audit`}>{d.object_label}</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </>
  );
}

function LogView({ from, to }: { from: string; to: string }) {
  const lookup = useLookup();
  const [f, setF] = useState({ actor: '', action: '', objectType: '', q: '' });
  const [page, setPage] = useState(1);
  const query = { from, to, ...f, page };
  const q = useQuery({ queryKey: ['audit', query], queryFn: () => api<{ total: number; page: number; pages: number; rows: Row[]; actions: { action: string; n: number }[] }>('/audit', { query }) });
  const set = (k: keyof typeof f, v: string) => {
    setF({ ...f, [k]: v });
    setPage(1);
  };
  return (
    <Card pad={false}>
      <div className="toolbar">
        <select value={f.actor} onChange={(e) => set('actor', e.target.value)} aria-label="操作者">
          <option value="">すべての操作者</option>
          {lookup.data?.users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>
        <select value={f.action} onChange={(e) => set('action', e.target.value)} aria-label="操作">
          <option value="">すべての操作</option>
          {q.data?.actions.map((a) => (
            <option key={a.action} value={a.action}>
              {a.action}
            </option>
          ))}
        </select>
        <select value={f.objectType} onChange={(e) => set('objectType', e.target.value)} aria-label="対象の種類">
          <option value="">すべての対象</option>
          {Object.entries(OBJ).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <input className="w-search" placeholder="対象の名前" value={f.q} onChange={(e) => set('q', e.target.value)} aria-label="対象の名前" />
        <a className="btn btn-secondary push" href={`/api/audit.csv${qs({ from, to, ...f })}`}>
          <Download size={16} /> CSV を出力
        </a>
      </div>
      {q.isLoading ? (
        <Loading />
      ) : q.error ? (
        <ErrorBox error={q.error} />
      ) : (
        <table className="table compact">
          <thead>
            <tr>
              <th>#</th>
              <th>日時</th>
              <th>操作者</th>
              <th>操作</th>
              <th>対象</th>
              <th>内容</th>
              <th>ハッシュ</th>
            </tr>
          </thead>
          <tbody>
            {q.data!.rows.map((r) => (
              <tr key={r.id}>
                <td className="mono muted">{r.id}</td>
                <td className="nowrap">{dateTime(r.at)}</td>
                <td>
                  {r.actor ?? 'システム'}
                  {r.department ? <div className="muted small">{r.department}</div> : null}
                </td>
                <td>
                  <span className={`act ${r.action === 'アクセス拒否' || r.action === 'ログイン失敗' ? 'act-deny' : ''}`}>{r.action}</span>
                </td>
                <td>
                  <span className="muted small">{OBJ[r.object_type] ?? r.object_type}</span>{' '}
                  {r.object_type === 'document' && r.object_id ? <Link to={`/documents/${r.object_id}`}>{r.object_label}</Link> : r.object_type === 'contract' && r.object_id ? <Link to={`/contracts/${r.object_id}`}>{r.object_label}</Link> : r.object_label}
                </td>
                <td className="small">{describe(r.detail)}</td>
                <td className="mono small muted">{r.hash.slice(0, 10)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="table-foot">
        <span className="muted">{q.data?.total.toLocaleString() ?? 0} 件</span>
        <Pager page={page} pages={q.data?.pages ?? 1} onPage={setPage} />
      </div>
    </Card>
  );
}
