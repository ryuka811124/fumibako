import { describe, expect, it } from 'vitest';
import { emptyFilters, mergeFilters, parseQuery, quote, toEngineFilter, tokenize } from '../../shared/searchQuery';
import { extractTerms, suggestTypes } from '../../shared/classify';
import { diffStats, diffText, sentences } from '../../shared/textdiff';

describe('search query', () => {
  it('keeps quoted parts together, also after a prefix and with full-width spaces', () => {
    expect(tokenize('秘密保持　相手:"青葉 物流" "損害 賠償" -草案')).toEqual(['秘密保持', '相手:"青葉 物流"', '"損害 賠償"', '-草案']);
  });
  it('turns prefixes into filters and leaves the words for the engine', () => {
    const q = parseQuery('秘密保持 相手:青葉物流 種別：NDA 部署:営業部 年:2026 満了<2027/03/31 "損害賠償" -草案');
    expect(q.text).toBe('秘密保持 "損害賠償" -草案');
    expect(q.filters).toMatchObject({ partners: ['青葉物流'], types: ['NDA'], departments: ['営業部'], years: [2026], endBefore: '2027-03-31' });
    expect(q.ignored).toEqual([]);
  });
  it('scopes to the title or the contents, and reports prefixes it cannot use', () => {
    expect(parseQuery('タイトル:覚書').field).toBe('title');
    expect(parseQuery('タイトル:覚書').text).toBe('覚書');
    expect(parseQuery('本文:"自動的に更新"').field).toBe('content');
    const bad = parseQuery('年:令和8 満了<来月 色:赤 http://example.test');
    expect(bad.ignored).toEqual(['年:令和8', '満了<来月', '色:赤']);
    expect(bad.text).toBe('http://example.test');
  });
  it('builds engine filters with the reader filter always last', () => {
    const f = mergeFilters(parseQuery('相手:青葉物流 相手:"北斗 精機"').filters, { types: ['秘密保持契約'], years: [2026] });
    const out = toEngineFilter(f, ['all', 'user:7']);
    expect(out).toEqual([
      ['partner = "青葉物流"', 'partner = "北斗 精機"'],
      ['type = "秘密保持契約"'],
      ['year = 2026'],
      'readers IN ["all", "user:7"]'
    ]);
    expect(toEngineFilter({ ...emptyFilters(), endAfter: '2027-01-01' }, ['all'])[0]).toBe('end_ts >= 1798761600');
    expect(() => toEngineFilter(emptyFilters(), [])).toThrow();
  });
  it('escapes quotes so a value cannot widen the filter', () => {
    expect(quote('a" OR readers = "role:admin')).toBe('"a\\" OR readers = \\"role:admin"');
    expect(toEngineFilter({ ...emptyFilters(), partners: ['x" OR "1'] }, ['all'])[0]).toEqual(['partner = "x\\" OR \\"1"']);
  });
});

describe('classification', () => {
  it('ranks types by keywords, weighting the title', () => {
    const s = suggestTypes('秘密保持契約書', '甲及び乙は、秘密情報を目的外使用してはならない。業務委託に関して開示する。');
    expect(s[0]).toMatchObject({ code: 'NDA', matched: ['秘密保持', '秘密情報', '目的外使用'] });
    expect(s.map((x) => x.code)).toContain('SVC');
    expect(suggestTypes('写真', '風景')).toEqual([]);
  });
  it('reads the partner, period, amount and renewal terms from contract text', () => {
    const text = `サンプル商事株式会社（以下「甲」）と株式会社青葉物流（以下「乙」）は、次のとおり契約する。
第3条 本契約の有効期間は、2026年4月1日から2027年3月31日までとする。期間満了の３か月前までに書面による申出がないときは、自動的に1年間更新する。
第5条 委託料は金12,000,000円とする。株式会社青葉物流は請求書を発行する。`;
    const t = extractTerms(text, 'サンプル商事株式会社');
    expect(t).toMatchObject({ partner: '株式会社青葉物流', startDate: '2026-04-01', endDate: '2027-03-31', amount: 12_000_000, autoRenew: true, renewalMonths: 12, noticeDays: 90 });
    expect(t.evidence.period).toBe('2026年4月1日から2027年3月31日まで');
  });
  it('leaves out what is not there', () => {
    expect(extractTerms('本規程は2026年4月1日から施行する。', 'サンプル商事株式会社')).toMatchObject({ partner: null, startDate: null, amount: null, autoRenew: false, noticeDays: null });
  });
});

describe('version compare', () => {
  it('splits Japanese text into sentences', () => {
    expect(sentences('第1条 目的。\n第2条 定義。第3条')).toEqual(['第1条 目的。', '第2条 定義。', '第3条']);
    // a 。 inside brackets does not end the sentence
    expect(sentences('上限とする（故意による場合を除く。）。次の文。')).toEqual(['上限とする（故意による場合を除く。）。', '次の文。']);
  });
  it('shows a changed figure inside a sentence, and added sentences whole', () => {
    const before = '委託料は金10,000,000円とする。支払は翌月末とする。';
    const after = '委託料は金12,000,000円とする。支払は翌月末とする。遅延損害金は年3%とする。';
    const blocks = diffText(before, after);
    expect(blocks[0]).toEqual({ kind: 'change', parts: [{ kind: 'same', text: '委託料は金1' }, { kind: 'del', text: '0' }, { kind: 'add', text: '2' }, { kind: 'same', text: ',000,000円とする。' }] });
    expect(blocks[1]).toEqual({ kind: 'same', text: '支払は翌月末とする。' });
    expect(blocks[2]).toEqual({ kind: 'add', text: '遅延損害金は年3%とする。' });
    expect(diffStats(blocks)).toEqual({ added: 1, removed: 0, changed: 1 });
  });
});
