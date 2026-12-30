import { diffArrays, diffChars } from 'diff';

/**
 * Compares two versions' text. Sentences (split after 。 or a line break) are matched first;
 * a sentence replaced by one sentence is then compared character by character, so a changed
 * number or name inside a clause stands out instead of the whole clause.
 */
export type Part = { kind: 'same' | 'add' | 'del'; text: string };
export type Block = { kind: 'same'; text: string } | { kind: 'add' | 'del'; text: string } | { kind: 'change'; parts: Part[] };

export function sentences(text: string): string[] {
  // split after 。．！？ outside brackets, and at every line break: "（…を除く。）。" stays one sentence
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  for (const ch of text.replace(/\r\n?/g, '\n')) {
    if (ch === '\n') {
      out.push(cur);
      cur = '';
      depth = 0;
      continue;
    }
    cur += ch;
    if ('（「『(【'.includes(ch)) depth++;
    else if ('）」』)】'.includes(ch)) depth = Math.max(0, depth - 1);
    else if (depth === 0 && '。．！？'.includes(ch)) {
      out.push(cur);
      cur = '';
    }
  }
  out.push(cur);
  return out.filter((s) => s.trim().length > 0);
}

export function diffText(before: string, after: string): Block[] {
  const changes = diffArrays(sentences(before), sentences(after));
  const out: Block[] = [];
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const next = changes[i + 1];
    if (c.removed && next?.added && c.value.length === next.value.length) {
      // one-for-one replacements: show what changed inside each sentence
      c.value.forEach((old, k) => {
        const parts = diffChars(old, next.value[k]).map((p): Part => ({ kind: p.added ? 'add' : p.removed ? 'del' : 'same', text: p.value }));
        out.push({ kind: 'change', parts });
      });
      i++;
      continue;
    }
    for (const s of c.value) out.push({ kind: c.added ? 'add' : c.removed ? 'del' : 'same', text: s });
  }
  return out;
}

export function diffStats(blocks: Block[]): { added: number; removed: number; changed: number } {
  return {
    added: blocks.filter((b) => b.kind === 'add').length,
    removed: blocks.filter((b) => b.kind === 'del').length,
    changed: blocks.filter((b) => b.kind === 'change').length
  };
}
