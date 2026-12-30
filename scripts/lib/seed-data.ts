// Sample data for the demo company サンプル商事株式会社. Every company and person here is made up.
import type { Role } from '../../server/db/types.js';

export const OWN = 'サンプル商事株式会社';
export const OWN_ADDRESS = '東京都千代田区丸の内一丁目9番9号';
export const OWN_CEO = '代表取締役 青山 一郎';

export const DEPARTMENTS = [
  { code: 'KIKAKU', name: '経営企画部' },
  { code: 'SALES', name: '営業部' },
  { code: 'PROC', name: '購買部' },
  { code: 'LOGI', name: '物流部' },
  { code: 'IT', name: '情報システム部' },
  { code: 'GA', name: '総務部' },
  { code: 'LEGAL', name: '法務部' },
  { code: 'AUDIT', name: '内部監査室' }
] as const;
export type DeptCode = (typeof DEPARTMENTS)[number]['code'];

export interface SeedUser {
  key: string;
  email: string;
  name: string;
  kana: string;
  dept: DeptCode;
  title: string;
  role: Role;
  manager: string | null;
}

const u = (key: string, name: string, kana: string, dept: DeptCode, title: string, role: Role, manager: string | null, email = `${key}@fumibako.example`): SeedUser => ({ key, email, name, kana, dept, title, role, manager });

export const USERS: SeedUser[] = [
  u('takagi', '高木 正人', 'たかぎ まさと', 'KIKAKU', '取締役 経営企画部長', 'manager', null),
  u('yoshida', '吉田 奈緒', 'よしだ なお', 'KIKAKU', '経営企画課', 'member', 'takagi'),
  u('ishida', '石田 健太', 'いしだ けんた', 'SALES', '営業部長', 'manager', 'takagi'),
  u('ogawa', '小川 美咲', 'おがわ みさき', 'SALES', '営業第一課', 'member', 'ishida'),
  u('sasaki', '佐々木 亮', 'ささき りょう', 'SALES', '営業第一課', 'member', 'ishida'),
  u('murakami', '村上 由佳', 'むらかみ ゆか', 'SALES', '営業第二課', 'member', 'ishida'),
  u('okamoto', '岡本 大輔', 'おかもと だいすけ', 'SALES', '営業第二課', 'member', 'ishida'),
  u('kato', '加藤 隆', 'かとう たかし', 'PROC', '購買部長', 'manager', 'takagi'),
  u('nakajima', '中島 翔', 'なかじま しょう', 'PROC', '購買課', 'member', 'kato'),
  u('kondo', '近藤 舞', 'こんどう まい', 'PROC', '購買課', 'member', 'kato'),
  u('yamamoto', '山本 誠一', 'やまもと せいいち', 'LOGI', '物流部長', 'manager', 'takagi'),
  u('shimizu', '清水 早紀', 'しみず さき', 'LOGI', '物流管理課', 'member', 'yamamoto'),
  u('hayashi', '林 健司', 'はやし けんじ', 'IT', '情報システム部長', 'manager', 'takagi'),
  u('saito', '斎藤 翼', 'さいとう つばさ', 'IT', 'システム運用課', 'member', 'hayashi'),
  u('admin', '渡辺 浩二', 'わたなべ こうじ', 'IT', 'システム管理者', 'admin', 'hayashi'),
  u('matsuda', '松田 恵子', 'まつだ けいこ', 'GA', '総務部長', 'manager', 'takagi'),
  u('inoue', '井上 結衣', 'いのうえ ゆい', 'GA', '総務課', 'member', 'matsuda'),
  u('matsui', '松井 孝', 'まつい たかし', 'LEGAL', '法務部長', 'legal', 'takagi'),
  u('morimoto', '森本 彩', 'もりもと あや', 'LEGAL', '法務課長', 'legal', 'matsui'),
  u('maeda', '前田 楓', 'まえだ かえで', 'LEGAL', '法務課', 'legal', 'morimoto'),
  u('fujii', '藤井 誠', 'ふじい まこと', 'AUDIT', '内部監査室長', 'auditor', 'takagi')
];

export const RETENTION = [
  { code: 'CONTRACT10', name: '契約書（終了後10年）', basis: 'contract_end', years: 10, action: 'review' },
  { code: 'TRADE7', name: '取引書類（作成後7年）', basis: 'created', years: 7, action: 'delete' },
  { code: 'POLICY10', name: '規程（作成後10年）', basis: 'created', years: 10, action: 'review' },
  { code: 'MINUTES10', name: '議事録（作成後10年）', basis: 'created', years: 10, action: 'review' },
  { code: 'GENERAL5', name: '一般文書（作成後5年）', basis: 'created', years: 5, action: 'delete' }
] as const;

export const TYPES = [
  { code: 'NDA', name: '秘密保持契約', label: 'CONTRACT10', approval: true, contract: true, doc: '秘密保持契約書' },
  { code: 'SVC', name: '業務委託契約', label: 'CONTRACT10', approval: true, contract: true, doc: '業務委託契約書' },
  { code: 'SALES', name: '売買基本契約', label: 'CONTRACT10', approval: true, contract: true, doc: '売買基本契約書' },
  { code: 'LICENSE', name: 'ライセンス契約', label: 'CONTRACT10', approval: true, contract: true, doc: 'ソフトウェア使用許諾契約書' },
  { code: 'LEASE', name: '賃貸借契約', label: 'CONTRACT10', approval: true, contract: true, doc: '賃貸借契約書' },
  { code: 'MEMO', name: '覚書', label: 'CONTRACT10', approval: true, contract: true, doc: '覚書' },
  { code: 'SOW', name: '作業範囲記述書', label: 'TRADE7', approval: false, contract: false, doc: '作業範囲記述書' },
  { code: 'PO', name: '注文書', label: 'TRADE7', approval: false, contract: false, doc: '注文書' },
  { code: 'POLICY', name: '社内規程', label: 'POLICY10', approval: true, contract: false, doc: '規程' },
  { code: 'MINUTES', name: '議事録', label: 'MINUTES10', approval: false, contract: false, doc: '議事録' },
  { code: 'REPORT', name: '報告書', label: 'GENERAL5', approval: false, contract: false, doc: '報告書' }
] as const;
export type TypeCode = (typeof TYPES)[number]['code'];

export interface SeedPartner {
  name: string;
  kana: string;
  industry: string;
  address: string;
  dept: DeptCode;
  /** What they do for us, as written in a contract. */
  work: string;
  types: TypeCode[];
  rep: string;
}

const p = (name: string, kana: string, industry: string, address: string, dept: DeptCode, work: string, types: TypeCode[], rep: string): SeedPartner => ({ name, kana, industry, address, dept, work, types, rep });

export const PARTNERS: SeedPartner[] = [
  p('株式会社青葉物流', 'あおばぶつりゅう', '物流', '埼玉県川口市青葉町2-14-3', 'LOGI', '輸配送業務', ['SVC', 'NDA'], '代表取締役 青葉 修'),
  p('北斗システム株式会社', 'ほくとしすてむ', 'ITサービス', '東京都港区芝浦三丁目4番1号', 'IT', '基幹システムの保守運用業務', ['SVC', 'LICENSE', 'NDA'], '代表取締役 北村 智也'),
  p('若葉食品株式会社', 'わかばしょくひん', '食品', '静岡県浜松市中央区若葉町5-1', 'SALES', '加工食品の売買', ['SALES', 'NDA'], '代表取締役 若林 和子'),
  p('東雲精機株式会社', 'しののめせいき', '製造', '神奈川県相模原市緑区東雲台8-2', 'PROC', '精密部品の売買', ['SALES', 'NDA'], '代表取締役 東山 隆之'),
  p('白樺商会株式会社', 'しらかばしょうかい', '卸売', '北海道札幌市中央区白樺通1-3', 'SALES', '日用品の売買', ['SALES'], '代表取締役 白井 博'),
  p('朝凪印刷株式会社', 'あさなぎいんさつ', '印刷', '東京都文京区朝凪町3-7-2', 'GA', '印刷物の制作業務', ['SVC'], '代表取締役 朝倉 洋'),
  p('株式会社みなと設備', 'みなとせつび', '設備保守', '神奈川県横浜市中区港町6-1', 'GA', '空調・給排水設備の保守点検業務', ['SVC'], '代表取締役 港 一樹'),
  p('株式会社藍染デザイン', 'あいぞめでざいん', 'デザイン', '東京都渋谷区藍染坂2-5', 'SALES', '販促物のデザイン制作業務', ['SVC', 'NDA'], '代表取締役 藍田 さくら'),
  p('合同会社ことのは翻訳', 'ことのはほんやく', '翻訳', '京都府京都市中京区言葉町11', 'KIKAKU', '契約書・技術資料の翻訳業務', ['SVC', 'NDA'], '代表社員 言野 葉子'),
  p('株式会社ひだまり不動産', 'ひだまりふどうさん', '不動産', '東京都千代田区日溜町1-1-8', 'GA', '事務所の賃貸借', ['LEASE'], '代表取締役 日高 誠'),
  p('山桜化成株式会社', 'やまざくらかせい', '化学', '千葉県市原市山桜台3-9', 'PROC', '樹脂原料の売買', ['SALES', 'NDA'], '代表取締役 山崎 桜'),
  p('株式会社翠光電子', 'すいこうでんし', '電子部品', '長野県諏訪市翠光町4-2', 'PROC', '電子部品の売買', ['SALES', 'NDA'], '代表取締役 翠川 光'),
  p('銀河ソフトウェア株式会社', 'ぎんがそふとうぇあ', 'ソフトウェア', '東京都品川区銀河台2-8-1', 'IT', '業務アプリケーションの使用許諾', ['LICENSE', 'SVC', 'NDA'], '代表取締役 銀山 星矢'),
  p('株式会社かすみ清掃', 'かすみせいそう', 'ビルメンテナンス', '東京都台東区霞町5-3', 'GA', '事務所の清掃業務', ['SVC'], '代表取締役 霞 礼子'),
  p('湊川運輸株式会社', 'みなとがわうんゆ', '運送', '兵庫県神戸市兵庫区湊川町2-6', 'LOGI', '貨物の運送業務', ['SVC'], '代表取締役 湊川 健'),
  p('株式会社つばさ人材', 'つばさじんざい', '人材サービス', '大阪府大阪市北区翼町1-4', 'GA', '受付・事務の業務', ['SVC', 'NDA'], '代表取締役 翼 真理'),
  p('有限会社小春堂', 'こはるどう', '文具', '東京都中央区小春通3-2', 'GA', '事務用品の売買', ['SALES'], '取締役 小春 茂'),
  p('株式会社紅葉リース', 'もみじりーす', 'リース', '東京都新宿区紅葉台4-1-1', 'GA', '複合機の賃貸借', ['LEASE'], '代表取締役 紅林 達也'),
  p('夕凪コンサルティング株式会社', 'ゆうなぎこんさるてぃんぐ', 'コンサルティング', '東京都千代田区夕凪町2-2', 'KIKAKU', '中期経営計画の策定支援業務', ['SVC', 'NDA'], '代表取締役 夕田 渚'),
  p('株式会社千草ネットワーク', 'ちぐさねっとわーく', '通信', '東京都江東区千草橋1-9', 'IT', '社内ネットワークの運用監視業務', ['SVC', 'NDA'], '代表取締役 千田 草太'),
  p('霧島工業株式会社', 'きりしまこうぎょう', '製造', '宮崎県都城市霧島町7-3', 'PROC', '金属加工品の売買', ['SALES'], '代表取締役 霧山 剛'),
  p('株式会社琥珀データ', 'こはくでーた', 'データ分析', '東京都目黒区琥珀台1-2', 'SALES', '販売データの分析業務', ['SVC', 'NDA'], '代表取締役 琥田 透'),
  p('双葉梱包株式会社', 'ふたばこんぽう', '梱包資材', '埼玉県草加市双葉町3-3', 'LOGI', '梱包資材の売買', ['SALES'], '代表取締役 双田 二郎'),
  p('株式会社葵セキュリティ', 'あおいせきゅりてぃ', '警備', '東京都豊島区葵町2-10', 'GA', '施設の警備業務', ['SVC'], '代表取締役 葵 勇'),
  p('鳴海電機株式会社', 'なるみでんき', '電機', '愛知県名古屋市緑区鳴海台5-5', 'PROC', '電装品の売買', ['SALES', 'NDA'], '代表取締役 鳴海 浩'),
  p('株式会社楓クラウド', 'かえでくらうど', 'クラウド', '東京都渋谷区楓坂3-3-3', 'IT', 'クラウドサービスの利用', ['LICENSE', 'SVC', 'NDA'], '代表取締役 楓 大地'),
  p('緑川農産株式会社', 'みどりかわのうさん', '農産物', '熊本県熊本市北区緑川町1-1', 'SALES', '農産物の売買', ['SALES'], '代表取締役 緑川 実'),
  p('株式会社あかね広告', 'あかねこうこく', '広告', '東京都港区茜坂4-4', 'SALES', 'Web広告の運用業務', ['SVC', 'NDA'], '代表取締役 茜 佳奈'),
  p('雪見倉庫株式会社', 'ゆきみそうこ', '倉庫', '千葉県船橋市雪見町6-2', 'LOGI', '倉庫の賃貸借', ['LEASE', 'SVC'], '代表取締役 雪村 学'),
  p('株式会社潮騒マリン', 'しおさいまりん', '海運', '神奈川県横浜市鶴見区潮騒町2-2', 'LOGI', '海上輸送の手配業務', ['SVC'], '代表取締役 潮田 海斗'),
  p('桔梗テクノ株式会社', 'ききょうてくの', '製造', '岐阜県大垣市桔梗町3-1', 'PROC', '成形部品の売買', ['SALES', 'NDA'], '代表取締役 桔梗 直樹'),
  p('株式会社すずらん保険サービス', 'すずらんほけんさーびす', '保険代理', '東京都中央区鈴蘭通2-1', 'GA', '損害保険の代理業務', ['SVC'], '代表取締役 鈴木 蘭'),
  p('朝霧メディカル株式会社', 'あさぎりめでぃかる', '医療機器', '大阪府吹田市朝霧台1-5', 'SALES', '衛生用品の売買', ['SALES', 'NDA'], '代表取締役 朝霧 恵'),
  p('株式会社木漏れ日オフィス', 'こもれびおふぃす', 'オフィス家具', '東京都台東区木漏日町3-8', 'GA', 'オフィス家具の売買', ['SALES'], '代表取締役 木村 陽'),
  p('若潮水産株式会社', 'わかしおすいさん', '水産', '静岡県焼津市若潮町2-9', 'SALES', '水産加工品の売買', ['SALES'], '代表取締役 若潮 浩二'),
  p('株式会社蒼天エナジー', 'そうてんえなじー', 'エネルギー', '東京都港区蒼天台5-1', 'GA', '電力の供給', ['SVC'], '代表取締役 蒼井 天'),
  p('菜の花フーズ株式会社', 'なのはなふーず', '食品', '千葉県成田市菜の花町1-2', 'SALES', '冷凍食品の売買', ['SALES', 'NDA'], '代表取締役 菜野 花子'),
  p('株式会社流星モビリティ', 'りゅうせいもびりてぃ', '車両', '愛知県豊田市流星町8-8', 'LOGI', '配送車両の賃貸借', ['LEASE', 'SVC'], '代表取締役 流山 星'),
  p('柊ケミカル株式会社', 'ひいらぎけみかる', '化学', '大阪府堺市西区柊町2-3', 'PROC', '洗浄剤の売買', ['SALES'], '代表取締役 柊 恭平'),
  p('株式会社石蕗通商', 'つわぶきつうしょう', '商社', '東京都中央区石蕗橋1-6', 'SALES', '輸入雑貨の売買', ['SALES', 'NDA'], '代表取締役 石川 蕗子'),
  p('月島精密株式会社', 'つきしませいみつ', '製造', '東京都大田区月島台4-2', 'PROC', '検査治具の製作業務', ['SVC', 'SALES', 'NDA'], '代表取締役 月岡 精一'),
  p('株式会社萌黄教育', 'もえぎきょういく', '研修', '東京都新宿区萌黄町2-7', 'GA', '社員研修の実施業務', ['SVC'], '代表取締役 萌田 黄介'),
  p('錦織繊維株式会社', 'にしきおりせんい', '繊維', '石川県金沢市錦織町3-3', 'PROC', '作業衣の売買', ['SALES'], '代表取締役 錦 織江'),
  p('株式会社瑠璃ラボ', 'るりらぼ', '研究開発', '茨城県つくば市瑠璃台1-1', 'KIKAKU', '新商品の共同研究', ['NDA', 'SVC'], '代表取締役 瑠璃川 学'),
  p('六花ロジスティクス株式会社', 'りっかろじすてぃくす', '物流', '北海道苫小牧市六花町2-4', 'LOGI', '保管・入出庫業務', ['SVC', 'NDA'], '代表取締役 六田 花'),
  p('株式会社凪テック', 'なぎてっく', 'ITサービス', '福岡県福岡市中央区凪町3-1', 'IT', 'ヘルプデスク業務', ['SVC', 'NDA'], '代表取締役 凪 拓海'),
  p('浅葱建設株式会社', 'あさぎけんせつ', '建設', '東京都江戸川区浅葱町5-2', 'GA', '事務所の内装工事', ['SVC'], '代表取締役 浅葱 健'),
  p('株式会社紫苑会計サービス', 'しおんかいけいさーびす', '経理代行', '東京都千代田区紫苑町1-3', 'KIKAKU', '経理業務の代行', ['SVC', 'NDA'], '代表取締役 紫田 苑子'),
  p('天空ドローン株式会社', 'てんくうどろーん', '機器', '長野県松本市天空台2-2', 'LOGI', '倉庫の在庫点検業務', ['SVC', 'NDA'], '代表取締役 天野 空'),
  p('株式会社さくら草メディア', 'さくらそうめでぃあ', '広告', '東京都中野区桜草町4-1', 'SALES', '動画広告の制作業務', ['SVC', 'NDA'], '代表取締役 桜井 草太'),
  p('常盤システム開発株式会社', 'ときわしすてむかいはつ', 'ソフトウェア', '東京都千代田区常盤橋2-5', 'IT', '受発注システムの開発業務', ['SVC', 'LICENSE', 'NDA'], '代表取締役 常盤 開'),
  p('株式会社東風エンジニアリング', 'こちえんじにありんぐ', 'エンジニアリング', '神奈川県川崎市川崎区東風町1-8', 'PROC', '設備の据付業務', ['SVC'], '代表取締役 東風 吉彦'),
  p('若竹物産株式会社', 'わかたけぶっさん', '商社', '大阪府大阪市中央区若竹町3-3', 'SALES', '業務用資材の売買', ['SALES', 'NDA'], '代表取締役 若竹 誠'),
  p('株式会社綾織ファブリック', 'あやおりふぁぶりっく', '繊維', '岐阜県岐阜市綾織町2-1', 'SALES', 'ノベルティ製品の売買', ['SALES'], '代表取締役 綾部 織'),
  p('宵月エンタープライズ株式会社', 'よいづきえんたーぷらいず', 'サービス', '東京都港区宵月台6-2', 'KIKAKU', '市場調査業務', ['SVC', 'NDA'], '代表取締役 宵田 月夫')
];

export const DEPT_LIBRARY: Record<DeptCode, { code: string; name: string; description: string }> = {
  KIKAKU: { code: 'LIB-KIKAKU', name: '経営企画部 文書', description: '経営計画・調査・業務委託の契約と資料' },
  SALES: { code: 'LIB-SALES', name: '営業部 文書', description: '取引先との売買・業務委託の契約と提案資料' },
  PROC: { code: 'LIB-PROC', name: '購買部 文書', description: '仕入先との基本契約・注文書・品質関連書類' },
  LOGI: { code: 'LIB-LOGI', name: '物流部 文書', description: '運送・保管の委託契約と倉庫の賃貸借' },
  IT: { code: 'LIB-IT', name: '情報システム部 文書', description: 'システム保守・ライセンス・クラウドの契約' },
  GA: { code: 'LIB-GA', name: '総務部 文書', description: '事務所・設備・清掃・警備の契約' },
  LEGAL: { code: 'LIB-LEGAL', name: '法務部 文書', description: '契約審査の記録と法務資料' },
  AUDIT: { code: 'LIB-AUDIT', name: '内部監査室 文書', description: '監査計画と監査報告' }
};

export const POLICIES = [
  ['文書管理規程', '文書の作成・保存・廃棄の手続と保存期間を定める。'],
  ['契約審査規程', '契約の締結前に法務部が行う審査の範囲と手続を定める。'],
  ['職務権限規程', '役職ごとの決裁の権限と金額の基準を定める。'],
  ['情報セキュリティ規程', '情報資産の取扱いとアクセス権の管理を定める。'],
  ['個人情報保護規程', '個人情報の取得・利用・提供・管理の方法を定める。'],
  ['印章管理規程', '社印・代表者印の保管と押印の手続を定める。'],
  ['稟議規程', '稟議の起案・回付・決裁の手続を定める。'],
  ['反社会的勢力排除規程', '取引開始時の確認と契約条項の扱いを定める。'],
  ['内部通報規程', '通報窓口と通報者の保護を定める。'],
  ['在宅勤務規程', '在宅勤務の対象者・手続・情報管理を定める。'],
  ['旅費規程', '出張の申請と旅費の精算方法を定める。'],
  ['電子取引データ保存規程', '電子取引で受け取った書類の保存方法を定める。']
] as const;
