// kintone の受注に取り込む CSV（先方のひな形「kintone取込ひな形.csv」「kintone取込_コード対応表.xlsx」2026-12 版と同じ形）。
//   ・Shift-JIS（cp932）／CRLF／1 行目は見出し（63 列）
//   ・受注は 得意先ごと・拠点ごとに 1 件。明細は商品（時間帯）ごとに 1 行
//   ・一般利用は月次明細の「kintoneアプリ入力」の行と金額が一致する（全額返金・請求書払いを除き、更新料を含む）
// 対応表に無い得意先・金額の合わない予約は、黙って出さずに warnings で知らせる。
import { LocationId } from '../../lib/api';
import {
  KeiriCheckin, KeiriOtherSale, HourBuckets, FEE_CATEGORIES,
  billingLabel, buildGeneralDetail, detailAmount, inDetail, isFullRefund, isInvoice, isRecurringMember, isRecurringRow,
  monthRange, personName, reservationNo, splitHours, toExcl,
} from './keiriCsv';

const HEADER =
  'レコードの開始行,出荷予定日,お届け先送り状印字（会社名）,お届け先住所,NO.,商品検索,ご注文数,発注単位,単価（税抜）,単価（税込）,税区分,内訳,総入数,伝票枚数,大箱数,バンド,通常箱,合計伝票枚数,受注メモ,送り状種別,クール区分,連絡先印字[届け先に連絡先印字],お届け先顧客名,お届け先郵便番号,お届け先電話番号,届け先と同じ場合チェック,送り状種別NO,伝票依頼主,伝票依頼主名,伝票依頼主郵便番号,伝票依頼主住所,伝票依頼主アパートマンション名,伝票依頼主電話番号,支払方法,支払種別,記事項目,記事NO,個数口NO,個数口表示,クールNO,出荷拠点検索,商品カテゴリ,同梱ご注文数,運賃請求,交換伝票枚数,受注伝票枚数,abc,依頼主顧客コード検索,お届け先顧客コード,お届け先顧客コード検索,箱なし伝票枚数,請求先顧客コード検索,スプレーパウチ割数,スプレーパウチ入数,iPOSH400mlスプレー出荷数,iPOSH400mlパウチ出荷数,お届け先_請求先コード,入力方法,引き当て処理[引当不要],マイナス,配達日設定,配達指定日,お届け先送り状印字（部署支店）1'.split(',');

interface Customer { code: string; name: string; label: string } // label = 送り状印字名
// 対応表の「得意先」シート。得意先が増えたらここに足す
const c = (code: string, name: string, label = name): Customer => ({ code, name: `${name}《体育館》`, label: `${label}《体育館》` });
const CUSTOMERS: Customer[] = [
  c('0000761', 'FiND basketball'),
  c('0000659', 'MUGEN Skillz Academy'),
  c('11378', 'NPO法人秋田スポーツPLUS', 'NPO法人秋田ｽﾎﾟｰﾂPLUS'),
  c('10734', 'SOLTICA'),
  c('0000707', 'Young.Generation'),
  c('0000953', 'universe株式会社'),
  c('10733', 'バスケットボールスクールGOAT', 'ﾊﾞｽｹｯﾄﾎﾞｰﾙｽｸｰﾙGOAT'),
  c('0000497', '医療法人雄俊会'),
  c('0000683', '株式会社 M・S・C '),
  c('0000893', '株式会社あきた美じん'),
  c('0001011', '特定非営利活動法人ﾌﾞﾗｳﾌﾞﾘｯﾂ秋田ｽﾎﾟｰﾂﾈｯﾄﾜｰｸ'),
  c('10735', '秋田ノーザンハピネッツ㈱', '秋田ﾉｰｻﾞﾝﾊﾋﾟﾈｯﾂ㈱'),
  c('0001241', '秋田県相撲連盟'),
];
// 一般利用の得意先（2026-12-25 金子さんの対応表で《LaBOLA》から《ミニアプリ》に変更）。
// コードは kintone に登録後（2027 年 1 月）に共有される。届いたら【未定…】を書き換えると、CSV を出せるようになる
const GENERAL_CUSTOMER: Record<string, Customer> = {
  YABASE: { code: '【未定やばせ】', name: 'みんなの体育館やばせ《ミニアプリ》', label: 'みんなの体育館やばせ《ミニアプリ》' },
  ASP: { code: '【未定ASP】', name: 'みんなの体育館ASP《ミニアプリ》', label: 'みんなの体育館ASP《ミニアプリ》' },
};
/** 得意先コードがまだ決まっていない得意先の名前。1 件でもあれば CSV は作らない */
const PENDING_CUSTOMERS = Object.values(GENERAL_CUSTOMER).filter((x) => x.code.startsWith('【未定')).map((x) => x.name);
// 全角・半角、㈱と株式会社、空白、大文字・小文字の違いを無視して名前を比べる
const normalize = (s: string): string =>
  s.replace(/《.*?》/g, '').normalize('NFKC').replace(/\(株\)/g, '株式会社').replace(/\s/g, '').toLowerCase();
// アプリの請求先名と kintone の得意先名が違う団体（左: アプリ、右: 得意先コード）
const SAME_CUSTOMER: Record<string, string> = { やばせTTC: '0000707', TTC: '0000707' }; // Young.Generation
const ALIASES = new Map(Object.entries(SAME_CUSTOMER).map(([name, code]) => [normalize(name), code]));
const findCustomer = (name: string): Customer | undefined =>
  CUSTOMERS.find((x) => normalize(x.name) === normalize(name) || x.code === ALIASES.get(normalize(name)));

type Slot = 'weekdayDay' | 'weekdayNight' | 'sat' | 'sun' | 'holiday';
const SLOTS: Slot[] = ['weekdayDay', 'weekdayNight', 'sat', 'sun', 'holiday'];
interface LocationCodes {
  spot: number; // 平日昼のコード番号。平日夜・土・日・祝 はその続き番号
  annual: number;
  price: Record<Slot, number>;
  staff: { day: [number, number]; other: [number, number] }; // [コード番号, 値引（税抜・1 時間）]
  annualDiscount: number;
}
const CODES: Record<string, LocationCodes> = {
  YABASE: {
    spot: 1, annual: 6, price: { weekdayDay: 1500, weekdayNight: 2000, sat: 2000, sun: 2000, holiday: 2000 },
    staff: { day: [13, 750], other: [11, 1000] }, annualDiscount: 12,
  },
  ASP: {
    spot: 15, annual: 21, price: { weekdayDay: 2000, weekdayNight: 2500, sat: 2500, sun: 2500, holiday: 2500 },
    staff: { day: [27, 1000], other: [28, 1250] }, annualDiscount: 29,
  },
};
const ANNUAL_DISCOUNT = 250;
const TRAINING_CODE = 20;
const TRAINING_PRICES = [2000, 500, 1500, 1400, 3300];
// 社員の体育館は 50% 引き（2027-01-13 の利用分から）
const isStaff = (x: KeiriCheckin): boolean => x.memberTypeName === '社員';

interface Line { product: number; price: number; qty: number; unit: '枠' | '件' }
class Order {
  private lines = new Map<string, Line>();
  constructor(readonly customer: Customer) {}
  add(product: number, price: number, qty: number, unit: '枠' | '件' = '枠') {
    if (!qty) return;
    const key = `${product}_${price}`;
    const line = this.lines.get(key) || { product, price, qty: 0, unit };
    line.qty += qty;
    this.lines.set(key, line);
  }
  /** 利用の行 → 値引の行。それぞれ商品コード順 */
  sorted(): Line[] {
    return [...this.lines.values()].sort(
      (a, b) => Number(a.unit === '件') - Number(b.unit === '件') || a.product - b.product || b.price - a.price
    );
  }
  get amount(): number {
    return this.sorted().reduce((s, l) => s + l.price * l.qty, 0);
  }
}

/** 予約 1 件を受注の行に足す。通常の単価との差が、決まった値引で説明できないときは warnings に出す */
const addCheckin = (order: Order, x: KeiriCheckin, annual: boolean, warnings: string[]): void => {
  const amount = toExcl(detailAmount(x));
  const who = `${x.date} ${personName(x)}様（予約番号 ${reservationNo(x)}）`;
  if (x.facilityType !== 'GYM') {
    if (!amount) return; // マンスリー会員・社員の無料利用は出さない
    const unit = amount / x.duration;
    if (!TRAINING_PRICES.includes(unit)) warnings.push(`${who}: トレーニングルームの単価 ${unit} 円は対応表にありません`);
    order.add(TRAINING_CODE, unit, x.duration);
    return;
  }
  const codes = CODES[x.location];
  const h: HourBuckets = splitHours(x.date, x.startTime, x.duration);
  SLOTS.forEach((s, i) => order.add((annual ? codes.annual : codes.spot) + i, codes.price[s], h[s]));
  const gap = SLOTS.reduce((sum, s) => sum + codes.price[s] * h[s], 0) - amount;
  if (gap === 0) return;
  const other = h.total - h.weekdayDay;
  const { day, other: rest } = codes.staff;
  if (isStaff(x)) {
    order.add(day[0], -day[1], h.weekdayDay, '件');
    order.add(rest[0], -rest[1], other, '件');
    if (gap !== day[1] * h.weekdayDay + rest[1] * other) warnings.push(`${who}: 社員の利用料が、対応表の社員割引と合いません（実際の金額 ${amount} 円・税抜）`);
  } else if (isRecurringMember(x.memberTypeName)) {
    order.add(codes.annualDiscount, -ANNUAL_DISCOUNT, h.total, '件');
    if (gap !== ANNUAL_DISCOUNT * h.total) warnings.push(`${who}: 定期の値引が 1 時間 ${ANNUAL_DISCOUNT} 円と合いません（実際の金額 ${amount} 円・税抜）`);
  } else {
    warnings.push(`${who}: 通常の料金より ${gap} 円（税抜）低くなっています。クーポンなど、対応表にない値引です`);
  }
};

const toRows = (order: Order, shipDate: string): (string | number)[][] => {
  const lines = order.sorted();
  const total = lines.reduce((s, l) => s + l.qty, 0);
  const { code, name, label } = order.customer;
  return lines.map((l, i) => [
    i === 0 ? '*' : '', shipDate, label, '', i + 1, `${code}MY2${String(l.product).padStart(5, '0')}`, l.qty, l.unit,
    l.price, Math.round(l.price * 1.1), '課税10%', '受注', 1, l.qty, 0, 0, l.qty, total, '', '発払い', '常温', 1, name, '', '',
    'Copy', 0, 'ローカルパワー', '株式会社ローカルパワー', '010-0962', '秋田県秋田市八橋大畑2-3-1', 'White Cube 1F', '018-838-6943',
    '一括請求', 4, '取扱い注意', 1, 3, '個数枠組みと個数を印字する', 0, 17, 'その他', 0, 'なし', 0, total, 'A',
    code, code, code, 0, code, 4, 12, 0, 0, code, '自動', 1, '', '', '', '',
  ]);
};

export interface KintoneFile {
  filename: string;
  rows: (string | number)[][];
  warnings: string[];
  /** 得意先コードが未定の得意先。空でないときは取り込みに使えない */
  pending: string[];
  orders: { code: string; name: string; location: string; amount: number }[];
}

export const buildKintoneCsv = (checkins: KeiriCheckin[], otherSales: KeiriOtherSale[], from: string): KintoneFile => {
  const { first, last } = monthRange(from);
  const warnings: string[] = [];
  const rows: (string | number)[][] = [HEADER];
  const orders: KintoneFile['orders'] = [];
  for (const location of ['YABASE', 'ASP'] as LocationId[]) {
    const items = checkins.filter(
      (x) => x.location === location && x.date >= first && x.date <= last && inDetail(x) && !isFullRefund(x)
    );
    // 一般利用（請求書払いを除く）＋ 登録料／更新料
    const general = new Order(GENERAL_CUSTOMER[location]);
    items.filter((x) => !isInvoice(x)).forEach((x) => addCheckin(general, x, false, warnings));
    otherSales
      .filter((o) => o.location === location && o.date >= first && o.date <= last && FEE_CATEGORIES.includes(o.category))
      .forEach((o) => {
        const price = toExcl(o.amount);
        if (!TRAINING_PRICES.includes(price)) warnings.push(`${o.date} ${o.memo || ''}: 登録料／更新料 ${price} 円（税抜）は対応表にありません`);
        general.add(TRAINING_CODE, price, 1);
      });
    // 月次明細の「kintoneアプリ入力」の行と照らし合わせる
    const detail = buildGeneralDetail(checkins, location, first, otherSales).rows;
    const target = Number(detail[detail.length - 1][location === 'ASP' ? 15 : 14]) || 0;
    if (target !== general.amount) {
      warnings.push(`${general.customer.name}: 合計 ${general.amount} 円が、月次明細の「kintoneアプリ入力」${target} 円と合いません`);
    }
    // 請求書払い（定期団体・一般の団体）: 請求先ごとに受注を分ける
    const invoices = new Map<string, Order>();
    const unknown = new Map<string, number>();
    for (const x of items.filter((v) => isInvoice(v) && detailAmount(v) > 0)) {
      const name = billingLabel(x);
      const customer = findCustomer(name);
      if (!customer) {
        unknown.set(name, (unknown.get(name) || 0) + toExcl(detailAmount(x)));
        continue;
      }
      if (!invoices.has(customer.code)) invoices.set(customer.code, new Order(customer));
      addCheckin(invoices.get(customer.code)!, x, isRecurringRow(x), warnings);
    }
    unknown.forEach((amount, name) =>
      warnings.push(`「${name}」（${GENERAL_CUSTOMER[location].name}・${amount} 円・税抜）は得意先コードがないため、CSV に入っていません`)
    );
    for (const order of [general, ...invoices.values()]) {
      const r = toRows(order, last);
      if (r.length === 0) continue;
      rows.push(...r);
      orders.push({ code: order.customer.code, name: order.customer.name, location, amount: order.amount });
    }
  }
  return { filename: `kintone取込_${first.slice(0, 7)}.csv`, rows, warnings, pending: PENDING_CUSTOMERS, orders };
};

// ---------------------------------------------------------------- Shift-JIS（cp932）
let sjis: Map<string, [number, number]> | null = null;
/** ブラウザには Shift-JIS に変換する機能が無いので、読み取り側（TextDecoder）から逆引きの表を作る */
const sjisTable = (): Map<string, [number, number]> => {
  if (sjis) return sjis;
  const decoder = new TextDecoder('shift_jis');
  const map = new Map<string, [number, number]>();
  for (let hi = 0x81; hi <= 0xfc; hi++) {
    if ((hi > 0x9f && hi < 0xe0) || hi === 0xed || hi === 0xee) continue;
    for (let lo = 0x40; lo <= 0xfc; lo++) {
      if (lo === 0x7f) continue;
      const ch = decoder.decode(new Uint8Array([hi, lo]));
      if (ch.length === 1 && ch !== '\ufffd' && !map.has(ch)) map.set(ch, [hi, lo]);
    }
  }
  sjis = map;
  return map;
};
export const encodeShiftJis = (text: string): Uint8Array<ArrayBuffer> => {
  const out: number[] = [];
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (code < 0x80) out.push(code);
    else if (code >= 0xff61 && code <= 0xff9f) out.push(code - 0xff61 + 0xa1); // 半角カナ
    else out.push(...(sjisTable().get(ch) || [0x3f]));
  }
  return new Uint8Array(out);
};
