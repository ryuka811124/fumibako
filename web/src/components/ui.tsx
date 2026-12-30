import { AlertTriangle, CheckCircle2, Clock, Loader2, Lock, Timer, X, XCircle } from 'lucide-react';
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { ContractStatus, DocStatus, Urgency } from '../types';

export function Button({ kind = 'secondary', busy, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary' | 'secondary' | 'danger' | 'ghost'; busy?: boolean }) {
  return (
    <button {...rest} className={`btn btn-${kind} ${rest.className ?? ''}`} disabled={rest.disabled || busy}>
      {busy ? <Loader2 size={16} className="spin" /> : null}
      {children}
    </button>
  );
}

export function Card({ title, actions, children, className = '', pad = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={`card ${className}`}>
      {title || actions ? (
        <header className="card-head">
          {title ? <h2>{title}</h2> : <span />}
          {actions ? <div className="card-actions">{actions}</div> : null}
        </header>
      ) : null}
      <div className={pad ? 'card-body' : ''}>{children}</div>
    </section>
  );
}

export function PageHead({ title, sub, actions, crumbs }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; crumbs?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        {crumbs ? <div className="crumbs">{crumbs}</div> : null}
        <h1>{title}</h1>
        {sub ? <p className="sub">{sub}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </div>
  );
}

export const Loading = ({ text = '読み込み中…' }: { text?: string }) => (
  <div className="loading">
    <Loader2 className="spin" size={20} /> {text}
  </div>
);

export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>;

export function ErrorBox({ error }: { error: unknown }) {
  return (
    <div className="error-box">
      <XCircle size={18} /> {error instanceof Error ? error.message : '読み込みに失敗しました'}
    </div>
  );
}

const DOC_STATUS: Record<DocStatus, string> = { 下書き: 'draft', 承認待ち: 'pending', 承認済: 'ok', 差戻し: 'rejected' };
export function DocStatusBadge({ status }: { status: DocStatus }) {
  return <span className={`badge badge-${DOC_STATUS[status]}`}>{status}</span>;
}

const C_STATUS: Record<ContractStatus, string> = { 下書き: 'draft', 承認待ち: 'pending', 有効: 'ok', 満了: 'muted', 解約: 'muted' };
export function ContractStatusBadge({ status }: { status: ContractStatus }) {
  return <span className={`badge badge-${C_STATUS[status]}`}>{status}</span>;
}

export function UrgencyBadge({ u }: { u: Urgency }) {
  if (u.level === 'none') return <span className="muted small">{u.label}</span>;
  const Icon = u.level === 'expired' ? XCircle : u.level === 'critical' ? AlertTriangle : u.level === 'warning' ? Timer : Clock;
  return (
    <span className={`urgency urgency-${u.level}`}>
      <Icon size={14} />
      {u.label}
    </span>
  );
}

export function ConfBadge({ value }: { value: string }) {
  if (value === '機密')
    return (
      <span className="badge badge-secret">
        <Lock size={12} /> 機密
      </span>
    );
  return <span className={`badge ${value === '公開' ? 'badge-public' : 'badge-plain'}`}>{value}</span>;
}

export const Done = ({ children }: { children: ReactNode }) => (
  <span className="done">
    <CheckCircle2 size={15} /> {children}
  </span>
);

export function Modal({ title, onClose, children, wide, footer }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    ref.current?.querySelector<HTMLElement>('input, textarea, select, button.btn-primary')?.focus();
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header>
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="閉じる">
            <X size={18} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer ? <footer>{footer}</footer> : null}
      </div>
    </div>
  );
}

export function Field({ label, hint, children, error }: { label: string; hint?: ReactNode; children: ReactNode; error?: string | null }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {error ? <span className="field-error">{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { id: T; label: ReactNode; count?: number }[] }) {
  return (
    <div className="tabs" role="tablist">
      {items.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} className={value === t.id ? 'tab active' : 'tab'} onClick={() => onChange(t.id)}>
          {t.label}
          {t.count !== undefined ? <span className="tab-count">{t.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** Text with the search engine's highlight markers turned into <mark>, never into HTML. */
export function Highlighted({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < text.length) {
    const s = text.indexOf('\u0002', i);
    if (s < 0) {
      parts.push(text.slice(i));
      break;
    }
    if (s > i) parts.push(text.slice(i, s));
    const e = text.indexOf('\u0003', s);
    const end = e < 0 ? text.length : e;
    parts.push(<mark key={key++}>{text.slice(s + 1, end)}</mark>);
    i = end + 1;
  }
  return <>{parts}</>;
}

export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="pager">
      <Button kind="ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        前へ
      </Button>
      <span>
        {page} / {pages}
      </span>
      <Button kind="ghost" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        次へ
      </Button>
    </div>
  );
}

/** An in-app confirmation: ask(text, label, run) opens it; render the returned element. */
export function useConfirm() {
  const [c, setC] = useState<{ text: string; label: string; run: () => void; danger?: boolean } | null>(null);
  const element = c ? (
    <Modal
      title="確認"
      onClose={() => setC(null)}
      footer={
        <>
          <Button onClick={() => setC(null)}>キャンセル</Button>
          <Button
            kind={c.danger ? 'danger' : 'primary'}
            autoFocus
            onClick={() => {
              c.run();
              setC(null);
            }}
          >
            {c.label}
          </Button>
        </>
      }
    >
      <p className="confirm-text">{c.text}</p>
    </Modal>
  ) : null;
  const ask = (text: string, label: string, run: () => void, danger = false) => setC({ text, label, run, danger });
  return [ask, element] as const;
}
