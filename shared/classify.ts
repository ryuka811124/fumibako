import { isDay, type Day } from './dates.js';

/**
 * Rule-based help for registering a document: the likely document type from weighted keywords,
 * and contract terms read from the text (partner, period, amount, renewal and notice).
 * Every suggestion says which words it came from, and nothing is saved until the user confirms.
 */
export interface TypeRule {
  code: string;
  name: string;
  keywords: [string, number][];
}

export const TYPE_RULES: TypeRule[] = [
  { code: 'NDA', name: '秘密保持契約', keywords: [['秘密保持', 5], ['機密情報', 3], ['秘密情報', 3], ['NDA', 4], ['目的外使用', 2]] },
  { code: 'SVC', name: '業務委託契約', keywords: [['業務委託', 5], ['委託業務', 4], ['受託者', 2], ['再委託', 2], ['善良なる管理者', 1]] },
  { code: 'SALES', name: '売買基本契約', keywords: [['売買', 4], ['個別契約', 2], ['検収', 2], ['所有権', 2], ['瑕疵', 1], ['契約不適合', 2]] },
  { code: 'LICENSE', name: 'ライセンス契約', keywords: [['使用許諾', 5], ['ライセンス', 4], ['ロイヤリティ', 3], ['許諾製品', 2]] },
  { code: 'LEASE', name: '賃貸借契約', keywords: [['賃貸借', 5], ['賃料', 3], ['敷金', 3], ['原状回復', 2]] },
  { code: 'SOW', name: '作業範囲記述書', keywords: [['作業範囲', 5], ['成果物', 3], ['納期', 2], ['受入基準', 3], ['マイルストーン', 2]] },
  { code: 'MEMO', name: '覚書', keywords: [['覚書', 5], ['変更する', 2], ['読み替える', 2], ['原契約', 3]] },
  { code: 'PO', name: '注文書', keywords: [['注文書', 5], ['発注', 3], ['注文番号', 3], ['単価', 1]] },
  { code: 'POLICY', name: '社内規程', keywords: [['規程', 5], ['第1条（目的）', 2], ['適用範囲', 2], ['施行', 3], ['改廃', 2]] },
  { code: 'MINUTES', name: '議事録', keywords: [['議事録', 5], ['出席者', 3], ['決定事項', 3], ['次回', 1]] }
];

export interface TypeSuggestion {
  code: string;
  name: string;
  score: number;
  matched: string[];
}

const count = (text: string, word: string) => text.split(word).length - 1;

/** Types ranked by keyword weight; words in the title count three times. At most 3, strongest first. */
export function suggestTypes(title: string, text: string, rules: TypeRule[] = TYPE_RULES): TypeSuggestion[] {
  const out: TypeSuggestion[] = [];
  for (const r of rules) {
    let score = 0;
    const matched: string[] = [];
    for (const [word, weight] of r.keywords) {
      const n = count(text, word) + 3 * count(title, word);
      if (n > 0) {
        score += weight * Math.min(n, 5);
        matched.push(word);
      }
    }
    if (score > 0) out.push({ code: r.code, name: r.name, score, matched });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 3);
}

export interface ExtractedTerms {
  partner: string | null;
  startDate: Day | null;
  endDate: Day | null;
  amount: number | null;
  autoRenew: boolean;
  renewalMonths: number | null;
  noticeDays: number | null;
  evidence: Record<string, string>;
}

const ZEN = '０１２３４５６７８９';
const toAscii = (s: string) => s.replace(/[０-９]/g, (c) => String(ZEN.indexOf(c))).replace(/，/g, ',');

function jaDay(y: string, m: string, d: string): Day | null {
  const day = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  return isDay(day) ? day : null;
}

const FORMS = ['株式会社', '合同会社', '有限会社'];
const BOUNDARY = /[\s、。，,「」『』（）()・:：]/;
const PARTICLE = /[はがとをにのでへも]/;

/** Company names: the legal form plus the name on whichever side has one ("株式会社青葉物流", "北斗精機株式会社"). */
export function companyNames(text: string): string[] {
  const out: string[] = [];
  for (const form of FORMS) {
    let at = text.indexOf(form);
    while (at >= 0) {
      let r = at + form.length;
      while (r < text.length && r - at - form.length < 20 && !BOUNDARY.test(text[r]) && !PARTICLE.test(text[r])) r++;
      const right = text.slice(at + form.length, r);
      let l = at;
      while (l > 0 && at - l < 20 && !BOUNDARY.test(text[l - 1]) && !PARTICLE.test(text[l - 1])) l--;
      const left = text.slice(l, at);
      if (right.length >= 2 && !FORMS.some((f) => right.startsWith(f))) out.push(form + right);
      else if (left.length >= 2) out.push(left + form);
      at = text.indexOf(form, at + form.length);
    }
  }
  return out;
}

const DATE = String.raw`(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日`;

/** Our own company's name, so the other party is the one picked. */
export function extractTerms(raw: string, ownCompany: string): ExtractedTerms {
  const text = toAscii(raw);
  // PDF text breaks lines inside sentences; the term patterns read it as one line
  const flat = text.replace(/[ \t]*\n[ \t]*/g, '');
  const evidence: Record<string, string> = {};

  let partner: string | null = null;
  const others = companyNames(text).filter((c) => c !== ownCompany.replace(/\s/g, ''));
  if (others.length) {
    const freq = new Map<string, number>();
    for (const c of others) freq.set(c, (freq.get(c) ?? 0) + 1);
    partner = [...freq].sort((a, b) => b[1] - a[1])[0][0];
    evidence.partner = partner;
  }

  let startDate: Day | null = null;
  let endDate: Day | null = null;
  const period = new RegExp(`${DATE}\\s*(?:から|より)\\s*${DATE}\\s*まで`).exec(flat);
  if (period) {
    startDate = jaDay(period[1], period[2], period[3]);
    endDate = jaDay(period[4], period[5], period[6]);
    evidence.period = period[0];
  }

  let amount: number | null = null;
  const money = /(?:金|総額|委託料|代金|対価)\s*([\d,]{4,})\s*円/.exec(flat);
  if (money) {
    amount = Number(money[1].replace(/,/g, ''));
    evidence.amount = money[0];
  }

  let autoRenew = false;
  let renewalMonths: number | null = null;
  const renew = /(?:自動的に|同一条件で)[^。]{0,20}?(\d+)\s*(か月|ヶ月|カ月|年)間?[^。]{0,10}?(?:更新|延長)/.exec(flat);
  if (renew) {
    autoRenew = true;
    renewalMonths = Number(renew[1]) * (renew[2] === '年' ? 12 : 1);
    evidence.renewal = renew[0];
  }

  let noticeDays: number | null = null;
  const notice = /(?:期間満了|満了日)の\s*(\d+)\s*(日|か月|ヶ月|カ月)前まで/.exec(flat);
  if (notice) {
    noticeDays = Number(notice[1]) * (notice[2] === '日' ? 1 : 30);
    evidence.notice = notice[0];
  }

  return { partner, startDate, endDate, amount, autoRenew, renewalMonths, noticeDays, evidence };
}
