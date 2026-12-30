import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { Button, Card, ErrorBox, Field, Loading, PageHead } from '../components/ui';
import { useLookup } from '../lookup';
import { useMe } from '../session';
import { useToast } from '../toast';

interface Settings {
  endThresholds: number[];
  noticeThresholds: number[];
  dailyAt: string;
  approvalAmountThreshold: number;
  executiveApproverId: number | null;
  legalApproverId: number | null;
  ownCompany: string;
  libraries: { id: number; name: string; grants: { principal: string; level: string; name: string }[] }[];
}

const LV: Record<string, string> = { read: '閲覧', edit: '編集', manage: 'フルコントロール' };

export function SettingsPage() {
  const me = useMe();
  const toast = useToast();
  const qc = useQueryClient();
  const lookup = useLookup();
  const q = useQuery({ queryKey: ['settings'], queryFn: () => api<Settings>('/settings') });
  const [f, setF] = useState({ endThresholds: '', noticeThresholds: '', dailyAt: '', approvalAmountThreshold: '', executiveApproverId: '', legalApproverId: '' });
  useEffect(() => {
    if (q.data)
      setF({
        endThresholds: q.data.endThresholds.join(', '),
        noticeThresholds: q.data.noticeThresholds.join(', '),
        dailyAt: q.data.dailyAt,
        approvalAmountThreshold: String(q.data.approvalAmountThreshold),
        executiveApproverId: String(q.data.executiveApproverId ?? ''),
        legalApproverId: String(q.data.legalApproverId ?? '')
      });
  }, [q.data]);
  const save = useMutation({
    mutationFn: () =>
      api('/settings', {
        method: 'PUT',
        body: {
          endThresholds: f.endThresholds,
          noticeThresholds: f.noticeThresholds,
          dailyAt: f.dailyAt,
          approvalAmountThreshold: Number(f.approvalAmountThreshold),
          executiveApproverId: f.executiveApproverId ? Number(f.executiveApproverId) : null,
          legalApproverId: f.legalApproverId ? Number(f.legalApproverId) : null
        }
      }),
    onSuccess: () => {
      toast('ok', '設定を保存しました');
      void qc.invalidateQueries({ queryKey: ['settings'] });
    },
    onError: (e) => toast('error', (e as Error).message)
  });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} />;
  const admin = me.role === 'admin';
  return (
    <>
      <PageHead title="設定" sub={admin ? '変更は監査ログに記録されます。' : '法務担当は閲覧のみです。変更はシステム管理者が行います。'} />
      <div className="grid-2">
        <Card title="契約期限の通知">
          <div className="form-grid one">
            <Field label="満了日の何日前に通知するか（自動更新のない契約）" hint="カンマ区切り。各しきい値で一度ずつ通知します">
              <input value={f.endThresholds} disabled={!admin} onChange={(e) => setF({ ...f, endThresholds: e.target.value })} />
            </Field>
            <Field label="更新拒絶の期限の何日前に通知するか（自動更新の契約）">
              <input value={f.noticeThresholds} disabled={!admin} onChange={(e) => setF({ ...f, noticeThresholds: e.target.value })} />
            </Field>
            <Field label="毎日の実行時刻（日本時間）">
              <input value={f.dailyAt} disabled={!admin} onChange={(e) => setF({ ...f, dailyAt: e.target.value })} />
            </Field>
          </div>
        </Card>
        <Card title="承認ルート">
          <div className="form-grid one">
            <Field label="役員決裁が必要になる契約金額（円）">
              <input inputMode="numeric" value={f.approvalAmountThreshold} disabled={!admin} onChange={(e) => setF({ ...f, approvalAmountThreshold: e.target.value })} />
            </Field>
            <Field label="法務確認の担当者">
              <select value={f.legalApproverId} disabled={!admin} onChange={(e) => setF({ ...f, legalApproverId: e.target.value })}>
                <option value="">法務担当の先頭の人</option>
                {lookup.data?.users
                  .filter((u) => u.role === 'legal')
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}（{u.title}）
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="役員決裁の担当者">
              <select value={f.executiveApproverId} disabled={!admin} onChange={(e) => setF({ ...f, executiveApproverId: e.target.value })}>
                <option value="">選んでください</option>
                {lookup.data?.users
                  .filter((u) => u.role === 'manager')
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}（{u.title}）
                    </option>
                  ))}
              </select>
            </Field>
          </div>
          {admin ? (
            <div className="form-actions">
              <Button kind="primary" onClick={() => save.mutate()} busy={save.isPending}>
                設定を保存
              </Button>
            </div>
          ) : null}
        </Card>
      </div>
      <Card title="ライブラリの権限" pad={false}>
        <table className="table">
          <thead>
            <tr>
              <th>ライブラリ</th>
              <th>権限</th>
            </tr>
          </thead>
          <tbody>
            {q.data.libraries.map((l) => (
              <tr key={l.id}>
                <td>{l.name}</td>
                <td>
                  {l.grants.map((g) => (
                    <span key={g.principal} className="grant">
                      {g.name}：{LV[g.level]}
                    </span>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
