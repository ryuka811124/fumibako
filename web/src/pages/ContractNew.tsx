import { useQueryClient } from '@tanstack/react-query';
import { FileUp, Quote, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { yen } from '../../../shared/format';
import { upload } from '../api';
import { Button, Card, Field, Loading, PageHead } from '../components/ui';
import { useLookup } from '../lookup';
import { useMe } from '../session';
import { useToast } from '../toast';

interface Analysis {
  title: string;
  textLength: number;
  excerpt: string;
  types: { code: string; name: string; score: number; matched: string[]; id: number | null }[];
  terms: { partner: string | null; startDate: string | null; endDate: string | null; amount: number | null; autoRenew: boolean; renewalMonths: number | null; noticeDays: number | null; evidence: Record<string, string> };
  partner: { id: number; name: string } | null;
  noText: boolean;
}

const EVIDENCE: [string, string][] = [
  ['partner', '相手方'],
  ['period', '契約期間'],
  ['amount', '金額'],
  ['renewal', '自動更新'],
  ['notice', '更新拒絶の通知期限']
];

export function ContractNewPage() {
  const me = useMe();
  const lookup = useLookup();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [a, setA] = useState<Analysis | null>(null);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState({
    title: '',
    typeId: 0,
    partnerId: 0,
    partnerName: '',
    departmentId: me.department_id,
    ownerId: me.id,
    startDate: '',
    endDate: '',
    amount: '',
    autoRenew: false,
    renewalMonths: '12',
    noticeDays: '',
    confidentiality: '社内',
    notes: ''
  });
  const read = async (file: File) => {
    setFile(file);
    setReading(true);
    setError(null);
    try {
      const r = await upload<Analysis>('/contracts/analyze', file);
      setA(r);
      const contractTypes = lookup.data?.types.filter((t) => t.is_contract) ?? [];
      const typeId = r.types.find((t) => contractTypes.some((c) => c.id === t.id))?.id ?? 0;
      setF((s) => ({
        ...s,
        title: r.title,
        typeId,
        partnerId: r.partner?.id ?? 0,
        partnerName: r.partner ? '' : (r.terms.partner ?? ''),
        startDate: r.terms.startDate ?? '',
        endDate: r.terms.endDate ?? '',
        amount: r.terms.amount ? String(r.terms.amount) : '',
        autoRenew: r.terms.autoRenew,
        renewalMonths: r.terms.renewalMonths ? String(r.terms.renewalMonths) : '12',
        noticeDays: r.terms.noticeDays ? String(r.terms.noticeDays) : ''
      }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setReading(false);
    }
  };
  const save = async () => {
    if (!file) return;
    setSaving(true);
    setError(null);
    try {
      const r = await upload<{ id: number; number: string; documentId: number }>('/contracts', file, {
        meta: {
          title: f.title,
          typeId: Number(f.typeId),
          partnerId: f.partnerId ? Number(f.partnerId) : null,
          partnerName: f.partnerId ? null : f.partnerName || null,
          departmentId: Number(f.departmentId),
          ownerId: Number(f.ownerId),
          startDate: f.startDate,
          endDate: f.endDate || null,
          amount: f.amount ? Number(f.amount.replace(/[,，]/g, '')) : null,
          autoRenew: f.autoRenew,
          renewalMonths: f.autoRenew ? Number(f.renewalMonths) : null,
          noticeDays: f.noticeDays ? Number(f.noticeDays) : null,
          notes: f.notes,
          confidentiality: f.confidentiality
        }
      });
      toast('ok', `契約 ${r.number} を下書きとして登録しました。契約書の承認を申請してください。`);
      void qc.invalidateQueries({ queryKey: ['contracts'] });
      void qc.invalidateQueries({ queryKey: ['lookup'] });
      nav(`/documents/${r.documentId}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const contractTypes = lookup.data?.types.filter((t) => t.is_contract) ?? [];
  const owners = lookup.data?.users.filter((u) => u.department_id === Number(f.departmentId)) ?? [];
  return (
    <>
      <PageHead crumbs={<Link to="/contracts">契約</Link>} title="契約を登録" sub="契約書のファイルから、相手方・期間・金額・更新条件を読み取ります。保存する前に、すべての値を確認してください。" />
      <ol className="wizard">
        <li className={!a ? 'on' : 'done'}>1. 契約書を選ぶ</li>
        <li className={a ? 'on' : ''}>2. 読み取り結果を確認</li>
        <li>3. 下書きとして登録 → 承認へ</li>
      </ol>
      {!a ? (
        <Card>
          <label
            className="drop"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const file = e.dataTransfer.files?.[0];
              if (file) void read(file);
            }}
          >
            <FileUp size={34} />
            <strong>契約書のファイルをここにドロップ、またはクリックして選択</strong>
            <span className="muted small">Word（.docx）または PDF。文字が読み取れるファイルに限ります。</span>
            <input type="file" accept=".docx,.pdf" onChange={(e) => e.target.files?.[0] && void read(e.target.files[0])} />
          </label>
          {reading ? <Loading text="本文を読み取っています…" /> : null}
          {error ? <div className="field-error">{error}</div> : null}
        </Card>
      ) : (
        <div className="grid-2 wide-right">
          <div className="stack">
            <Card title="読み取った内容">
              <p className="muted small">
                {file?.name}・{a.textLength.toLocaleString()} 文字
              </p>
              {a.noText ? <div className="notice notice-warn">本文の文字を読み取れませんでした（画像だけの PDF など）。値を手で入力してください。</div> : null}
              <dl className="evidence">
                {EVIDENCE.map(([k, label]) => (
                  <div key={k} className={a.terms.evidence[k] ? 'found' : 'missing'}>
                    <dt>{label}</dt>
                    <dd>
                      {a.terms.evidence[k] ? (
                        <>
                          <Quote size={12} /> {a.terms.evidence[k]}
                        </>
                      ) : (
                        <span className="muted">見つかりませんでした</span>
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
              {a.types.length ? (
                <div className="suggest">
                  <Sparkles size={15} />
                  <div>
                    <div className="small">種別の候補（キーワードの一致）</div>
                    {a.types.map((t) => (
                      <button key={t.code} type="button" className={`suggest-chip ${Number(f.typeId) === t.id ? 'on' : ''}`} onClick={() => t.id && setF({ ...f, typeId: t.id })}>
                        {t.name}
                        <span className="muted">（{t.matched.slice(0, 3).join('・')}）</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </Card>
            <Card title="本文の冒頭">
              <pre className="excerpt">{a.excerpt}</pre>
            </Card>
          </div>
          <Card title="契約の情報">
            <div className="form-grid">
              <Field label="契約名">
                <input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
              </Field>
              <Field label="契約の種別">
                <select value={f.typeId} onChange={(e) => setF({ ...f, typeId: Number(e.target.value) })}>
                  <option value={0}>選んでください</option>
                  {contractTypes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="相手先" hint={a.partner ? '登録済みの取引先と一致しました' : f.partnerName ? '新しい取引先として登録されます' : undefined}>
                <select value={f.partnerId} onChange={(e) => setF({ ...f, partnerId: Number(e.target.value) })}>
                  <option value={0}>新しい取引先（下に入力）</option>
                  {lookup.data?.partners.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </Field>
              {!f.partnerId ? (
                <Field label="新しい取引先の名前">
                  <input value={f.partnerName} onChange={(e) => setF({ ...f, partnerName: e.target.value })} />
                </Field>
              ) : null}
              <Field label="部署">
                <select value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: Number(e.target.value), ownerId: 0 })} disabled={me.role !== 'legal' && me.role !== 'admin'}>
                  {lookup.data?.departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="担当者">
                <select value={f.ownerId} onChange={(e) => setF({ ...f, ownerId: Number(e.target.value) })}>
                  <option value={0}>選んでください</option>
                  {owners.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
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
              <Field label="契約金額（円・税別）" hint={f.amount ? yen(Number(f.amount.replace(/[,，]/g, ''))) : '金額の定めがなければ空欄'}>
                <input inputMode="numeric" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
              </Field>
              <Field label="機密区分">
                <select value={f.confidentiality} onChange={(e) => setF({ ...f, confidentiality: e.target.value })}>
                  <option>社内</option>
                  <option>機密</option>
                </select>
              </Field>
              <label className="check span-2">
                <input type="checkbox" checked={f.autoRenew} onChange={(e) => setF({ ...f, autoRenew: e.target.checked })} /> 自動更新あり
              </label>
              {f.autoRenew ? (
                <Field label="更新期間（か月）">
                  <input inputMode="numeric" value={f.renewalMonths} onChange={(e) => setF({ ...f, renewalMonths: e.target.value })} />
                </Field>
              ) : null}
              <Field label="更新拒絶の通知期限（満了の何日前）" hint={f.autoRenew ? 'この日までに申し出ないと自動更新されます' : undefined}>
                <input inputMode="numeric" value={f.noticeDays} onChange={(e) => setF({ ...f, noticeDays: e.target.value })} />
              </Field>
              <Field label="メモ">
                <input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
              </Field>
            </div>
            {error ? <div className="field-error">{error}</div> : null}
            <div className="form-actions">
              <Button onClick={() => (setA(null), setFile(null))}>ファイルを選び直す</Button>
              <Button kind="primary" onClick={save} busy={saving}>
                下書きとして登録
              </Button>
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
