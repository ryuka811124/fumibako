import { useState } from 'react';
import type { Block } from '../../../shared/textdiff';

/** Sentence-level differences; a replaced sentence shows the changed characters inside it. */
export function DiffView({ blocks }: { blocks: Block[] }) {
  const [all, setAll] = useState(false);
  if (!blocks.some((b) => b.kind !== 'same')) return <p className="muted">本文に違いはありません。</p>;
  // long unchanged stretches are folded, keeping one sentence of context on each side
  const out: (Block | { kind: 'fold'; n: number })[] = [];
  blocks.forEach((b, i) => {
    if (all || b.kind !== 'same') return out.push(b);
    const near = blocks[i - 1]?.kind !== 'same' && i > 0 ? true : blocks[i + 1] && blocks[i + 1].kind !== 'same';
    if (near) return out.push(b);
    const last = out[out.length - 1];
    if (last && last.kind === 'fold') last.n++;
    else out.push({ kind: 'fold', n: 1 });
  });
  return (
    <div className="diff">
      {out.map((b, i) => {
        if (b.kind === 'fold')
          return (
            <button key={i} className="diff-fold" onClick={() => setAll(true)}>
              … 変更のない {b.n} 文（クリックで表示）
            </button>
          );
        if (b.kind === 'same') return <p key={i} className="d-same">{b.text}</p>;
        if (b.kind === 'add')
          return (
            <p key={i} className="d-add-line">
              <span className="d-sign">＋</span>
              {b.text}
            </p>
          );
        if (b.kind === 'del')
          return (
            <p key={i} className="d-del-line">
              <span className="d-sign">−</span>
              {b.text}
            </p>
          );
        if (b.kind !== 'change') return null;
        return (
          <p key={i} className="d-chg-line">
            <span className="d-sign">±</span>
            {b.parts.map((p, j) => (p.kind === 'same' ? <span key={j}>{p.text}</span> : p.kind === 'add' ? <ins key={j}>{p.text}</ins> : <del key={j}>{p.text}</del>))}
          </p>
        );
      })}
    </div>
  );
}
