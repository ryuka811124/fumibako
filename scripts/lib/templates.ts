// Contract and document texts for the sample data. Edits are the changes made between drafts,
// so the version history and the comparison show real clause changes.
import type { Doc } from './docgen.js';
import { OWN, OWN_ADDRESS, OWN_CEO, type SeedPartner } from './seed-data.js';

export type Edit = 'cap' | 'payment' | 'subcontract' | 'secrecy' | 'court' | 'antisocial' | 'inspection' | 'warranty';

export const EDIT_LABEL: Record<Edit, string> = {
  cap: '損害賠償の上限を追加',
  payment: '支払期日を変更',
  subcontract: '再委託の例外を追加',
  secrecy: '秘密保持の期間を5年に延長',
  court: '管轄裁判所を追記',
  antisocial: '反社会的勢力の排除条項を追加',
  inspection: '検収期間を15営業日に変更',
  warranty: '契約不適合の期間を1年に変更'
};

export const EDITS_BY_TYPE: Record<string, Edit[]> = {
  SVC: ['cap', 'payment', 'subcontract', 'secrecy', 'court', 'antisocial'],
  NDA: ['secrecy', 'court', 'cap'],
  SALES: ['inspection', 'warranty', 'payment', 'cap', 'antisocial', 'court'],
  LICENSE: ['cap', 'court', 'payment'],
  LEASE: ['court', 'antisocial']
};

export const jaDay = (d: string) => `${Number(d.slice(0, 4))}年${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日`;
const money = (n: number) => n.toLocaleString('ja-JP');
const noticeText = (days: number) => (days % 30 === 0 && days >= 60 ? `${days / 30}か月` : `${days}日`);

export interface Terms {
  start: string;
  end: string | null;
  amount: number | null;
  autoRenew: boolean;
  renewalMonths: number | null;
  noticeDays: number | null;
  signedOn: string;
}

function period(t: Terms, extra = ''): string {
  let s = `本契約の有効期間は、${jaDay(t.start)}から${t.end ? `${jaDay(t.end)}まで` : '解約されるまで'}とする。`;
  if (t.autoRenew && t.renewalMonths && t.noticeDays)
    s += `ただし、期間満了の${noticeText(t.noticeDays)}前までに、いずれの当事者からも書面による別段の申し出がないときは、本契約は同一条件でさらに${t.renewalMonths}か月間自動的に更新されるものとし、以後も同様とする。`;
  return s + extra;
}

const signature = (p: SeedPartner, t: Terms) => [
  '本契約締結の証として本書2通を作成し、甲乙記名押印のうえ、各1通を保有する。',
  `＞${jaDay(t.signedOn)}`,
  `＞甲　${OWN_ADDRESS}　${OWN}　${OWN_CEO}`,
  `＞乙　${p.address}　${p.name}　${p.rep}`
];

const court = (e: Set<Edit>) =>
  `本契約に関する一切の紛争については、${e.has('court') ? '東京地方裁判所又は東京簡易裁判所' : '東京地方裁判所'}を第一審の専属的合意管轄裁判所とする。`;
const secrecy = (e: Set<Edit>) =>
  `甲及び乙は、本契約に関して知り得た相手方の技術上又は営業上の情報を、相手方の書面による承諾なく第三者に開示又は漏えいしてはならない。この義務は、本契約の終了後${e.has('secrecy') ? '5' : '3'}年間存続する。`;
const damages = (e: Set<Edit>, cap: string) =>
  `甲又は乙は、本契約に違反して相手方に損害を与えたときは、その直接かつ通常の損害を賠償する。${e.has('cap') ? `ただし、賠償の額は、${cap}を上限とする（故意又は重大な過失による場合を除く。）。` : ''}`;
const antisocial = '甲及び乙は、自己又は自己の役員が暴力団その他の反社会的勢力に該当しないことを表明し、将来にわたって該当しないことを確約する。相手方がこれに違反したときは、何らの催告を要せず本契約を解除することができる。';
const payTerm = (e: Set<Edit>) => (e.has('payment') ? '翌々月10日' : '翌月末日');

/** Numbers the articles in order: "## 第n条（見出し）" followed by its text. */
function articles(list: [string, string | string[]][]): string[] {
  return list.flatMap(([head, body], i) => [`## 第${i + 1}条（${head}）`, ...(Array.isArray(body) ? body : [body])]);
}

export function contractDoc(type: string, docTitle: string, p: SeedPartner, t: Terms, e: Set<Edit>, product?: string): Doc {
  const intro = (what: string) => `${OWN}（以下「甲」という。）と${p.name}（以下「乙」という。）は、${what}に関し、次のとおり契約（以下「本契約」という。）を締結する。`;
  const amount = t.amount ?? 0;
  switch (type) {
    case 'NDA':
      return {
        title: docTitle,
        blocks: [
          intro(`${p.work}に係る取引の検討（以下「本目的」という。）`),
          ...articles([
            ['秘密情報', '本契約において秘密情報とは、本目的のために一方当事者（以下「開示者」という。）が相手方（以下「受領者」という。）に開示した技術上、営業上その他一切の情報であって、開示の際に秘密である旨を明示したものをいう。'],
            ['秘密保持', secrecy(e)],
            ['目的外使用の禁止', '受領者は、秘密情報を本目的以外のために使用してはならない。'],
            ['返還・破棄', '受領者は、開示者から求められたとき又は本契約が終了したときは、秘密情報を含む資料を速やかに返還又は破棄する。'],
            ['損害賠償', damages(e, '金1,000万円')],
            ['有効期間', period(t)],
            ['管轄', court(e)]
          ]),
          ...signature(p, t)
        ]
      };
    case 'SALES':
      return {
        title: docTitle,
        blocks: [
          intro(`${p.work}`),
          ...articles([
            ['目的', `本契約は、甲乙間の${p.work}に関する基本的事項を定めることを目的とする。`],
            ['個別契約', '個々の売買の品名、数量、単価、納期その他の条件は、甲が発行する注文書と乙の注文請書により成立する個別契約で定める。'],
            ['取引予定額', amount ? `本契約に基づく年間の取引予定総額は金${money(amount)}円（消費税別）とする。` : '取引の数量及び金額は、個別契約で定める。'],
            ['受渡し・検収', `甲は、目的物の受領後${e.has('inspection') ? '15' : '10'}営業日以内に検収を行い、その結果を乙に通知する。`],
            ['所有権及び危険負担', '目的物の所有権及び危険は、検収の完了をもって乙から甲に移転する。'],
            ['代金の支払', `甲は、毎月末日締めで当月に検収した目的物の代金を、${payTerm(e)}までに乙の指定する銀行口座に振り込んで支払う。`],
            ['契約不適合', `目的物が種類、品質又は数量に関して本契約の内容に適合しないときは、甲は引渡し後${e.has('warranty') ? '1年' : '6か月'}以内に限り、乙に対し履行の追完、代金の減額又は損害賠償を請求することができる。`],
            ['秘密保持', secrecy(e)],
            ['損害賠償', damages(e, '損害の原因となった個別契約の代金の総額')],
            ...(e.has('antisocial') ? ([['反社会的勢力の排除', antisocial]] as [string, string][]) : []),
            ['契約期間', period(t)],
            ['管轄', court(e)]
          ]),
          ...signature(p, t)
        ]
      };
    case 'LICENSE':
      return {
        title: docTitle,
        blocks: [
          intro(`${product ?? p.work}の使用許諾`),
          ...articles([
            ['使用許諾', `乙は甲に対し、${product ?? 'ソフトウェア'}（以下「許諾製品」という。）を甲の業務のために使用する非独占的かつ譲渡不能な権利を許諾する。`],
            ['対価', `甲は乙に対し、使用許諾の対価として総額金${money(amount)}円（消費税別）を、${payTerm(e)}までに支払う。`],
            ['禁止事項', '甲は、許諾製品の複製（バックアップを除く。）、改変、逆コンパイル及び第三者への再許諾を行ってはならない。'],
            ['保守', '乙は、契約期間中、許諾製品の不具合の修正版及び更新版を甲に提供する。'],
            ['保証の制限', '乙は、許諾製品が仕様書に従って動作することを保証し、それ以外の保証は行わない。'],
            ['損害賠償', damages(e, '甲が乙に支払った対価の総額')],
            ['契約期間', period(t)],
            ['管轄', court(e)]
          ]),
          ...signature(p, t)
        ]
      };
    case 'LEASE': {
      const months = t.end ? Math.max(1, Math.round((Date.parse(t.end) - Date.parse(t.start)) / (30.44 * 86400000))) : 12;
      const monthly = Math.round(amount / months / 1000) * 1000;
      return {
        title: docTitle,
        blocks: [
          `${p.name}（以下「乙」という。）と${OWN}（以下「甲」という。）は、${p.work}に関し、次のとおり契約（以下「本契約」という。）を締結する。`,
          ...articles([
            ['目的物', `乙は甲に対し、別紙記載の物件（以下「本物件」という。）を賃貸し、甲はこれを賃借する。`],
            ['使用目的', '甲は、本物件を甲の業務の用にのみ使用する。'],
            ['賃料', `契約期間中の賃料の総額は金${money(amount)}円（月額${money(monthly)}円、消費税別）とし、甲は毎月末日までに翌月分を支払う。`],
            ['保守・修繕', '本物件の通常の使用に必要な修繕は乙が行う。ただし、甲の責めに帰すべき事由による修繕はこの限りでない。'],
            ['原状回復', '本契約が終了したときは、甲は本物件を通常の損耗を除き原状に回復して乙に返還する。'],
            ...(e.has('antisocial') ? ([['反社会的勢力の排除', antisocial]] as [string, string][]) : []),
            ['契約期間', period(t)],
            ['管轄', court(e)]
          ]),
          ...signature(p, t)
        ]
      };
    }
    default:
      // 業務委託契約
      return {
        title: docTitle,
        blocks: [
          intro(`${p.work}の委託`),
          ...articles([
            ['目的', '甲は乙に対し、第2条に定める業務（以下「本業務」という。）を委託し、乙はこれを受託する。'],
            ['委託業務', `本業務の内容は、${p.work}とし、その詳細は甲乙が別途合意する作業範囲記述書に定める。`],
            [
              '委託料',
              `甲は乙に対し、本業務の対価として、委託料総額金${money(amount)}円（消費税別）を支払う。乙は毎月末日締めで当月分の請求書を発行し、甲は${payTerm(e)}までに乙の指定する銀行口座に振り込んで支払う。`
            ],
            ['再委託', `乙は、甲の書面による事前の承諾を得た場合に限り、本業務の全部又は一部を第三者に再委託することができる。${e.has('subcontract') ? 'ただし、乙の子会社への再委託については、事前に甲に通知すれば足りる。' : ''}`],
            ['秘密保持', secrecy(e)],
            ['個人情報', '乙は、本業務に関して取り扱う個人情報を、個人情報の保護に関する法律その他の関係法令に従い適切に管理する。'],
            ['損害賠償', damages(e, '損害の発生した月の委託料の12か月分')],
            ['解除', '甲又は乙は、相手方が本契約に違反し、相当の期間を定めて催告しても是正されないときは、本契約を解除することができる。'],
            ...(e.has('antisocial') ? ([['反社会的勢力の排除', antisocial]] as [string, string][]) : []),
            ['契約期間', period(t)],
            ['管轄', court(e)],
            ['協議', '本契約に定めのない事項又は本契約の解釈について疑義が生じた事項については、甲乙誠実に協議のうえ解決する。']
          ]),
          ...signature(p, t)
        ]
      };
  }
}

export function memoDoc(p: SeedPartner, origTitle: string, origSigned: string, from: string, amount: number, signedOn: string): Doc {
  return {
    title: '覚書',
    blocks: [
      `${OWN}（以下「甲」という。）と${p.name}（以下「乙」という。）は、甲乙間で${jaDay(origSigned)}付で締結した${origTitle}（以下「原契約」という。）に関し、次のとおり合意する。`,
      ...articles([
        ['委託料の変更', `原契約に定める委託料を、${jaDay(from)}以降、総額金${money(amount)}円（消費税別）に変更する。`],
        ['その他', '本覚書に定めのない事項は、原契約の定めに従う。'],
        ['有効期間', `本覚書の有効期間は、${jaDay(from)}から原契約の終了日までとする。`]
      ]),
      '本覚書締結の証として本書2通を作成し、甲乙記名押印のうえ、各1通を保有する。',
      `＞${jaDay(signedOn)}`,
      `＞甲　${OWN}　${OWN_CEO}`,
      `＞乙　${p.name}　${p.rep}`
    ]
  };
}

export function sowDoc(p: SeedPartner, contractNo: string, start: string, end: string | null): Doc {
  return {
    title: '作業範囲記述書',
    blocks: [
      `本書は、${OWN}と${p.name}との間の契約（契約番号 ${contractNo}）に基づく${p.work}の作業範囲を定める。`,
      '## 1. 作業内容',
      `(1) ${p.work}の実施　(2) 月次の作業報告書の提出　(3) 定例会議への出席（月1回）`,
      '## 2. 成果物',
      '月次作業報告書、作業手順書、課題管理表',
      '## 3. 体制',
      `乙は責任者1名と担当者2名以上を配置し、責任者の変更は事前に甲へ通知する。`,
      '## 4. スケジュール',
      `${jaDay(start)}から${end ? jaDay(end) : '契約終了日'}まで。作業日は平日9時から18時とする。`,
      '## 5. 受入基準',
      '甲は、月次作業報告書の受領後10営業日以内に内容を確認し、受入れの可否を通知する。'
    ]
  };
}

export function poDoc(p: SeedPartner, no: string, date: string, lines: { item: string; qty: number; price: number }[]): Doc {
  const total = lines.reduce((s, l) => s + l.qty * l.price, 0);
  return {
    title: '注文書',
    blocks: [
      `＞注文番号 ${no}`,
      `＞${jaDay(date)}`,
      `${p.name} 御中`,
      `下記のとおり注文いたします。${OWN} 購買部`,
      '## 明細',
      ...lines.map((l, i) => `${i + 1}. ${l.item}　数量 ${l.qty}　単価 ${money(l.price)}円　金額 ${money(l.qty * l.price)}円`),
      `合計金額 ${money(total)}円（消費税別）`,
      '## 条件',
      `納期：${jaDay(date.slice(0, 8) + '28')}　納入場所：${OWN} 物流センター　支払条件：売買基本契約の定めによる`
    ]
  };
}

export function policyDoc(name: string, purpose: string, rev: number, effective: string): Doc {
  const extra = rev >= 2 ? ['## 第6条（電子データの取扱い）', '電子データで作成又は受領した文書は、検索できる状態で、真実性を確保する措置を講じて保存する。'] : [];
  const extra3 = rev >= 3 ? ['## 第7条（教育）', '所管部署は、この規程の内容について、年1回以上社員への教育を行う。'] : [];
  return {
    title: name,
    blocks: [
      '## 第1条（目的）',
      `この規程は、${purpose.replace(/。$/, '')}ことを目的とする。`,
      '## 第2条（適用範囲）',
      `この規程は、${OWN}の役員及び従業員（契約社員、派遣社員を含む。）に適用する。`,
      '## 第3条（所管）',
      `この規程の所管は${name.includes('契約') || name.includes('反社') ? '法務部' : name.includes('情報') || name.includes('電子') ? '情報システム部' : '総務部'}とする。`,
      '## 第4条（手続）',
      `この規程に定める手続の詳細は、所管部署が別に定める細則による。${rev >= 2 ? '細則の改定は所管部署の長が承認する。' : ''}`,
      '## 第5条（違反時の措置）',
      'この規程に違反した者は、就業規則の定めにより懲戒の対象となることがある。',
      ...extra,
      ...extra3,
      `## 第${5 + (rev >= 2 ? 1 : 0) + (rev >= 3 ? 1 : 0) + 1}条（改廃）`,
      'この規程の改廃は、取締役会の決議による。',
      '## 附則',
      `この規程は、${jaDay(effective)}から施行する。`
    ]
  };
}

export function minutesDoc(dept: string, date: string, attendees: string[], topics: string[], decisions: string[]): Doc {
  return {
    title: `${dept} 定例会議 議事録`,
    blocks: [
      `日時：${jaDay(date)} 10:00〜11:00`,
      '場所：本社 第2会議室（オンライン併用）',
      `出席者：${attendees.join('、')}`,
      '## 議題',
      ...topics.map((t, i) => `${i + 1}. ${t}`),
      '## 決定事項',
      ...decisions.map((d) => `・${d}`),
      '## 次回',
      '翌月の第2火曜日に開催する。'
    ]
  };
}

export function reportDoc(title: string, dept: string, date: string, body: string[]): Doc {
  return { title, blocks: [`＞${jaDay(date)}`, `＞${dept}`, ...body] };
}
