import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Bell, Building, FolderOpen, Handshake, LayoutDashboard, LogOut, Search, Settings, ShieldCheck, Stamp, Workflow } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router';
import { api } from '../api';
import { relTime } from '../../../shared/format';
import { useMe } from '../session';
import type { Role } from '../types';

const ROLE: Record<Role, string> = { admin: 'システム管理者', legal: '法務', manager: '管理職', member: '一般', auditor: '監査' };

interface Notice {
  id: number;
  title: string;
  body: string;
  link: string;
  created_at: string;
  read_at: string | null;
}

function Notifications() {
  const me = useMe();
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const qc = useQueryClient();
  const ref = useRef<HTMLDivElement>(null);
  const list = useQuery({ queryKey: ['notifications'], queryFn: () => api<Notice[]>('/notifications'), enabled: open });
  const read = useMutation({
    mutationFn: (ids?: number[]) => api('/notifications/read', { body: { ids } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      void qc.invalidateQueries({ queryKey: ['me'] });
    }
  });
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);
  return (
    <div className="notice-wrap" ref={ref}>
      <button className="icon-btn bell" aria-label={`お知らせ（未読 ${me.unread} 件）`} onClick={() => setOpen((o) => !o)}>
        <Bell size={19} />
        {me.unread ? <span className="bell-count">{me.unread > 99 ? '99+' : me.unread}</span> : null}
      </button>
      {open ? (
        <div className="notice-pop">
          <header>
            <strong>お知らせ</strong>
            <button className="link" onClick={() => read.mutate(undefined)} disabled={!me.unread}>
              すべて既読にする
            </button>
          </header>
          <ul>
            {(list.data ?? []).length === 0 ? <li className="muted pad">お知らせはありません</li> : null}
            {(list.data ?? []).map((n) => (
              <li key={n.id} className={n.read_at ? '' : 'unread'}>
                <button
                  onClick={() => {
                    if (!n.read_at) read.mutate([n.id]);
                    setOpen(false);
                    nav(n.link);
                  }}
                >
                  <span className="n-title">{n.title}</span>
                  <span className="n-body">{n.body.split('\n')[0]}</span>
                  <span className="n-time">{relTime(n.created_at)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const me = useMe();
  const nav = useNavigate();
  const loc = useLocation();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const can = (...roles: Role[]) => roles.includes(me.role);
  const items: { to: string; label: string; icon: ReactNode; badge?: number; show?: boolean }[] = [
    { to: '/', label: 'ダッシュボード', icon: <LayoutDashboard size={18} /> },
    { to: '/libraries', label: '文書ライブラリ', icon: <FolderOpen size={18} /> },
    { to: '/search', label: '文書検索', icon: <Search size={18} /> },
    { to: '/contracts', label: '契約', icon: <Handshake size={18} /> },
    { to: '/partners', label: '取引先', icon: <Building size={18} /> },
    { to: '/approvals', label: '承認', icon: <Stamp size={18} />, badge: me.pendingApprovals },
    { to: '/audit', label: '監査レポート', icon: <ShieldCheck size={18} />, show: can('auditor', 'admin', 'legal') },
    { to: '/retention', label: '保存期間', icon: <Archive size={18} />, show: can('legal', 'admin', 'auditor') },
    { to: '/flows', label: '自動フロー', icon: <Workflow size={18} />, show: can('admin', 'legal', 'auditor') },
    { to: '/settings', label: '設定', icon: <Settings size={18} />, show: can('admin', 'legal') }
  ];
  const logout = async () => {
    await api('/logout', { body: {} });
    nav('/');
    // sign-out first (the session query keeps its observers), then forget everything else that was loaded
    qc.setQueryData(['me'], null);
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
  };
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">
          <svg viewBox="0 0 64 64" width="30" height="30" aria-hidden="true">
            <rect x="4" y="12" width="56" height="42" rx="8" fill="#e9d8b4" />
            <path d="M4 22h56" stroke="#1b5e5a" strokeWidth="4" />
            <rect x="24" y="30" width="16" height="10" rx="2" fill="#1b5e5a" />
          </svg>
          <div>
            <div className="brand-name">文箱</div>
            <div className="brand-sub">文書・契約管理</div>
          </div>
        </div>
        <nav>
          {items
            .filter((i) => i.show !== false)
            .map((i) => (
              <NavLink key={i.to} to={i.to} end={i.to === '/'} className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
                {i.icon}
                <span>{i.label}</span>
                {i.badge ? <span className="nav-badge">{i.badge}</span> : null}
              </NavLink>
            ))}
        </nav>
        <div className="side-foot">サンプル商事株式会社</div>
      </aside>
      <div className="main">
        <header className="top">
          <form
            className="top-search"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              nav(`/search?q=${encodeURIComponent(q)}`);
              setQ('');
            }}
          >
            <Search size={17} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="文書を検索（タイトル・部署・取引先・種別・本文）" aria-label="文書を検索" disabled={loc.pathname === '/search'} />
          </form>
          <div className="top-right">
            <Notifications />
            <div className="who">
              <div className="avatar" aria-hidden="true">
                {me.name.slice(0, 1)}
              </div>
              <div>
                <div className="who-name">{me.name}</div>
                <div className="who-sub">
                  {me.department}・{ROLE[me.role]}
                </div>
              </div>
            </div>
            <button className="icon-btn" onClick={logout} aria-label="ログアウト" title="ログアウト">
              <LogOut size={18} />
            </button>
          </div>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
