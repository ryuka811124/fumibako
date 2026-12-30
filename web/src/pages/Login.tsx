import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api';
import { Button } from '../components/ui';

const DEMO = [
  ['小川 美咲', '営業部・一般', 'ogawa'],
  ['石田 健太', '営業部長', 'ishida'],
  ['森本 彩', '法務課長', 'morimoto'],
  ['高木 正人', '取締役', 'takagi'],
  ['藤井 誠', '内部監査室長', 'fujii'],
  ['渡辺 浩二', 'システム管理者', 'admin']
];

export function LoginPage() {
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/login', { body: { email, password } });
      await qc.invalidateQueries();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="login">
      <div className="login-panel">
        <div className="login-brand">
          <svg viewBox="0 0 64 64" width="44" height="44" aria-hidden="true">
            <rect x="4" y="12" width="56" height="42" rx="8" fill="#1b5e5a" />
            <path d="M4 22h56" stroke="#e9d8b4" strokeWidth="4" />
            <rect x="24" y="30" width="16" height="10" rx="2" fill="#e9d8b4" />
          </svg>
          <div>
            <h1>文箱</h1>
            <p>文書・契約管理</p>
          </div>
        </div>
        <form onSubmit={submit} className="login-form">
          <label className="field">
            <span className="field-label">メールアドレス</span>
            <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label className="field">
            <span className="field-label">パスワード</span>
            <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
          {error ? <div className="field-error">{error}</div> : null}
          <Button kind="primary" type="submit" busy={busy}>
            ログイン
          </Button>
        </form>
        <div className="demo-users">
          <div className="demo-title">デモ用アカウント（パスワード：fumibako-demo）</div>
          <ul>
            {DEMO.map(([name, role, key]) => (
              <li key={key}>
                <button
                  type="button"
                  onClick={() => {
                    setEmail(`${key}@fumibako.example`);
                    setPassword('');
                  }}
                >
                  <strong>{name}</strong>
                  <span>{role}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="login-art" aria-hidden="true">
        <div className="paper p1" />
        <div className="paper p2" />
        <div className="paper p3" />
        <p>契約の登録から承認、期限の管理、監査まで。</p>
      </div>
    </div>
  );
}
