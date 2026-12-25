// 経理用CSV出力（先方の売上集計表フォーマットに合わせて生成）
// 参照: 体育館売上集計表_YYYY年M月_revXX.xlsx
//   - 一般利用明細（拠点別）
//   - 定期利用明細（拠点別・団体名グルーピング）
//   - 月次サマリー
// 自作システムのため Labora CSV → Excel の手動変換は不要。
// 予約データから直接この形式を出力する。
import { isHoliday as isJpHoliday } from '@holiday-jp/holiday_jp';
import { Checkin, LocationId } from '../../lib/api';
import { getLocationName } from '../../lib/locations';

// getCheckins が返す拡張フィールド（displayName 等）込みの型
export type KeiriCheckin = Checkin & {
  displayName?: string; // 表示名（団体名）
  userName?: string; // 氏名（担当者名）
  billingName?: string; // 請求先（定期明細の団体見出し）
  isInvoicePayment?: boolean;
  paymentMethod?: string | null; // INVOICE / LABOLA_CARD
  paymentId?: string | null; // Stripe の決済（cs_ で始まる）
  laboraReservationNo?: string; // LaBOLA から取り込んだ予約の予約番号
  laboraPaymentMethod?: string;
  importSource?: string; // 'labora:ASP' など（旧システムから取り込んだ予約）
  peopleCount?: number | null; // 利用人数（LaBOLA から取り込んだ予約など、分かるものだけ）
  refundAmount?: number; // 返金した額（税込）
  refundedAt?: string; // 返金した日時（ISO）
  refundByAdmin?: boolean; // 管理画面の「全額返金」で返金した予約
};

// キャンセル料をいただいた予約（利用開始の 24 時間前を過ぎてからのキャンセル）。数え方は server-lib/salesCore と同じにする
const isCancelFee = (c: KeiriCheckin): boolean => c.status === 'CANCELLED' && (c.cancelFee ?? 0) > 0;
// 売上に数える金額（税込）: 予約完了は利用料、キャンセル料をいただいた予約はキャンセル料、それ以外は 0
const salesAmount = (c: KeiriCheckin): number =>
  c.status === 'PAID' ? c.totalPrice || 0 : isCancelFee(c) ? c.cancelFee || 0 : 0;
// 決済のあとに管理画面の「全額返金」で全額を返した予約。売上（予約売上・売上タブ）には数えないが、
// 一般明細では利用した予約と同じく時間数・金額を出して合計に入れ、合計欄の下の「全額返金」の行で差し引く（経理の受注入力の流れに合わせる）
export const isFullRefund = (c: KeiriCheckin): boolean =>
  c.status === 'CANCELLED' && !isCancelFee(c) && !!c.refundByAdmin && (c.refundAmount ?? 0) > 0;
// 明細で時間数・金額を出す予約: 予約完了、キャンセル料をいただいたキャンセル（利用したものと同じに出す）、全額返金
export const inDetail = (c: KeiriCheckin): boolean => c.status === 'PAID' || isCancelFee(c) || isFullRefund(c);
// 明細に出す金額（税込）
export const detailAmount = (c: KeiriCheckin): number => (isFullRefund(c) ? c.totalPrice || 0 : salesAmount(c));
const CANCEL_FEE_NOTE = 'キャンセル料';
// 月額会員（マンスリーサブスク会員）の区分か。月額に含まれる 0 円の利用は備考を「サブスク利用」にする
const isMonthlyMember = (memberTypeName?: string | null): boolean =>
  /サブスク|マンスリー|月額|学生会員/.test(memberTypeName || '');

const WEEKDAY_LABELS = ['日', '月', '火', '水', '木', '金', '土'];

// 平日 昼/夜 の境界（ASP・やばせ共通で 17:00）
const DAY_NIGHT_BOUNDARY = 17;

// 税込 → 税抜（消費税10%）
export const toExcl = (taxIncluded: number): number => Math.round((taxIncluded || 0) / 1.1);

// 定期（年間契約／S-01等）の会員区分かどうか
const RECURRING_PATTERNS = ['S-01', 'S01', 'TR-00', 'TR00', 'TR-01', 'TR01', '定期'];
export const isRecurringMember = (memberTypeName?: string | null): boolean => {
  if (!memberTypeName) return false;
  const name = memberTypeName.toUpperCase();
  return RECURRING_PATTERNS.some((p) => name.includes(p.toUpperCase()));
};

// 予約内容ラベル
const facilityLabel = (facilityType: string): string => {
  switch (facilityType) {
    case 'GYM':
      return '体育館予約';
    // 集計表（先方の表）の名称にそろえる（相席の括弧の全角・半角も表のとおり）
    case 'TRAINING_PRIVATE':
      return 'トレーニングルーム（貸切プラン）';
    case 'TRAINING_SHARED':
      return 'トレーニングルーム(相席プラン）';
    default:
      return facilityType;
  }
};

// ASP一般明細の「区分」列。月額会員などの 0 円のトレーニングルーム利用は「トレーニングルーム(無料)」
const facilityCategory = (c: KeiriCheckin): string =>
  c.facilityType === 'GYM'
    ? '体育館'
    : c.status === 'PAID' && !(c.totalPrice > 0)
      ? 'トレーニングルーム(無料)'
      : 'トレーニングルーム';

// 旧システム（LaBOLA）で決済済みのまま取り込んだ予約。お金は旧システムの決済で入るので、アプリの入金予定明細には出さない
export const paidInOldSystem = (c: KeiriCheckin): boolean =>
  c.paymentMethod === 'LABOLA_CARD' && String(c.importSource || '').startsWith('labora:');
// 請求書払いか（定期団体の取り込み・管理者登録）。事前に決済した予約（カード・PayPay）は false
export const isInvoice = (c: KeiriCheckin): boolean => !!c.isInvoicePayment || c.paymentMethod === 'INVOICE';
// 定期明細に入れる予約: 定期の会員区分で、請求書払いのもの。
// 定期団体でも事前に決済した予約は、集計表と同じく一般明細に入れる
export const isRecurringRow = (c: KeiriCheckin): boolean => isRecurringMember(c.memberTypeName) && isInvoice(c);
// 明細の名前: 氏名（担当者名）。無ければ表示名
export const personName = (c: KeiriCheckin): string => c.userName || c.displayName || '';
// 予約番号: LaBOLA から取り込んだ予約はその番号、アプリの予約は予約ID
export const reservationNo = (c: KeiriCheckin): string => c.laboraReservationNo || c.id;
// 集計表での拠点の呼び名
const LOC_LABEL: Record<string, string> = { ASP: 'みんなの体育館ASP', YABASE: 'みんなの体育館やばせ' };

// 予約ステータス → 日本語
const statusLabel = (c: KeiriCheckin): string => {
  if (isFullRefund(c)) return '全額返金';
  switch (c.status) {
    case 'PAID':
      return '予約完了';
    case 'CANCELLED':
      return 'キャンセル';
    case 'PENDING':
      return '未決済';
    default:
      return c.status;
  }
};

// 利用時間を 平昼/平夜/土/日/祝 に時間単位で振り分け（祝日は曜日より優先）
export interface HourBuckets {
  weekdayDay: number; // 平昼
  weekdayNight: number; // 平夜
  sat: number; // 土
  sun: number; // 日
  holiday: number; // 祝
  total: number; // 合計
}
export const splitHours = (dateStr: string, startTime: string, duration: number): HourBuckets => {
  const b: HourBuckets = { weekdayDay: 0, weekdayNight: 0, sat: 0, sun: 0, holiday: 0, total: 0 };
  if (!startTime || !duration) return b;
  const d = new Date(`${dateStr}T00:00:00+09:00`);
  const dow = d.getDay();
  const holiday = isJpHoliday(d);
  const [hStr, mStr] = startTime.split(':');
  let cur = Number(hStr) + (Number(mStr || '0') / 60);
  let remaining = duration;
  // 1時間（または時境界）刻みで振り分け
  while (remaining > 1e-9) {
    const step = Math.min(1 - (cur - Math.floor(cur)) || 1, remaining);
    const hourOfDay = Math.floor(cur);
    if (holiday) b.holiday += step;
    else if (dow === 6) b.sat += step;
    else if (dow === 0) b.sun += step;
    else if (hourOfDay >= DAY_NIGHT_BOUNDARY) b.weekdayNight += step;
    else b.weekdayDay += step;
    cur += step;
    remaining -= step;
  }
  b.total = b.weekdayDay + b.weekdayNight + b.sat + b.sun + b.holiday;
  return b;
};

const ZERO_HOURS: HourBuckets = { weekdayDay: 0, weekdayNight: 0, sat: 0, sun: 0, holiday: 0, total: 0 };
const addHours = (a: HourBuckets, b: HourBuckets): void => {
  a.weekdayDay += b.weekdayDay; a.weekdayNight += b.weekdayNight; a.sat += b.sat; a.sun += b.sun; a.holiday += b.holiday; a.total += b.total;
};
const subHours = (a: HourBuckets, b: HourBuckets): void => {
  a.weekdayDay -= b.weekdayDay; a.weekdayNight -= b.weekdayNight; a.sat -= b.sat; a.sun -= b.sun; a.holiday -= b.holiday; a.total -= b.total;
};
const negHours = (b: HourBuckets): HourBuckets => {
  const n: HourBuckets = { ...ZERO_HOURS };
  subHours(n, b);
  return n;
};
// 合計行の時間数（0 も 0 と出す）
const hourCells = (b: HourBuckets): number[] => [b.weekdayDay, b.weekdayNight, b.sat, b.sun, b.holiday, b.total];

// 数値セル：0 は空欄（Excelの見た目に合わせる）
const numCell = (n: number): string | number => (n > 0 ? Math.round(n * 100) / 100 : '');
// 合計欄の下の足し引きの行: 0 は空欄、マイナスもそのまま出す
const signedCell = (n: number): string | number => (n !== 0 ? Math.round(n * 100) / 100 : '');

// 終了時刻を算出
const endTimeOf = (startTime: string, duration: number): string => {
  if (!startTime) return '';
  const [h, m] = startTime.split(':').map((v) => Number(v));
  const totalMin = h * 60 + (m || 0) + Math.round(duration * 60);
  const eh = Math.floor(totalMin / 60);
  const em = totalMin % 60;
  return `${String(eh).padStart(2, '0')}:${String(em).padStart(2, '0')}`;
};

const dowLabel = (dateStr: string): string => {
  const d = new Date(`${dateStr}T00:00:00+09:00`);
  return WEEKDAY_LABELS[d.getDay()];
};
const holidayCell = (dateStr: string): string =>
  isJpHoliday(new Date(`${dateStr}T00:00:00+09:00`)) ? '祝' : '';

export interface KeiriFile {
  filename: string;
  rows: (string | number)[][];
}

type Row = (string | number)[];

// 対象期間の年月ラベル（from の月を採用）
const periodLabel = (from: string): string => {
  const [yy, mm] = from.split('-');
  return `${Number(yy)}年${Number(mm)}月`;
};

// 一般利用明細
// 集計表と同じ並び: ASP は 体育館 → 体育館 合計 → トレーニングルーム → トレーニングルーム 合計 → ASP 合計。
// キャンセル料をいただいた予約は、利用した予約と同じく時間数と金額を出して合計に入れる（備考に「キャンセル料」）。
// 無料でキャンセルした予約は時間数 0・金額は空欄。
// 合計欄の下に、受注入力のための足し引き（全額返金・請求書払い・登録料／更新料）と、差し引いた「kintoneアプリ入力」の行を出す。
export const buildGeneralDetail = (
  checkins: KeiriCheckin[],
  location: LocationId,
  from: string,
  otherSales: KeiriOtherSale[] = []
): KeiriFile => {
  const isAsp = location === 'ASP';
  const label = periodLabel(from);
  const locName = LOC_LABEL[location] || getLocationName(location);
  const title = isAsp
    ? `${locName}　一般利用明細（体育館・トレーニングルーム）　${label}`
    : `${locName}　一般利用明細　${label}`;
  const tail = ['予約番号', '利用人数', '会員区分'];
  const header: Row = isAsp
    ? ['日付', '曜日', '祝日', '区分', '予約ステータス', '予約内容', '名前', '開始', '終了', '平昼(h)', '平夜(h)', '土(h)', '日(h)', '祝(h)', '合計(h)', '合計金額(税抜)', '備考', ...tail]
    : ['日付', '曜日', '祝日', '予約ステータス', '予約内容', '名前', '開始', '終了', '平昼(h)', '平夜(h)', '土(h)', '日(h)', '祝(h)', '合計(h)', '合計金額(税抜)', '備考', ...tail];
  const nameCol = isAsp ? 6 : 5; // 合計行の見出しを置く列（名前の列）
  const hourCol = isAsp ? 9 : 8; // 平昼(h) の列
  const amountCol = hourCol + 6; // 合計金額(税抜) の列
  const noteCol = amountCol + 1; // 備考の列

  const { first, last } = monthRange(from);
  const items = checkins
    .filter((c) => c.location === location && !isRecurringRow(c) && c.date >= first && c.date <= last)
    .filter((c) => c.status === 'PAID' || c.status === 'CANCELLED')
    .sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));

  const rows: Row[] = [[title], header];
  const totalRow = (text: string, hours: HourBuckets | null, amount: number | '', note = '', signed = false): Row => {
    const r: Row = new Array(header.length).fill('');
    r[nameCol] = text;
    if (hours) hourCells(hours).forEach((v, i) => (r[hourCol + i] = signed ? signedCell(v) : v));
    r[amountCol] = amount;
    r[noteCol] = note;
    return r;
  };

  const pushGroup = (list: KeiriCheckin[]): { hours: HourBuckets; amount: number } => {
    const hours: HourBuckets = { ...ZERO_HOURS };
    let amount = 0;
    for (const c of list) {
      const counted = inDetail(c);
      const buckets = counted ? splitHours(c.date, c.startTime, c.duration) : ZERO_HOURS;
      const amountExcl = toExcl(detailAmount(c));
      addHours(hours, buckets);
      amount += amountExcl;
      const common: Row = [
        statusLabel(c),
        facilityLabel(c.facilityType),
        personName(c),
        c.startTime || '',
        endTimeOf(c.startTime, c.duration),
        numCell(buckets.weekdayDay),
        numCell(buckets.weekdayNight),
        numCell(buckets.sat),
        numCell(buckets.sun),
        numCell(buckets.holiday),
        buckets.total,
        counted ? amountExcl : '',
        generalNote(c),
        ...detailTail(c),
      ];
      const head: Row = isAsp
        ? [c.date, dowLabel(c.date), holidayCell(c.date), facilityCategory(c)]
        : [c.date, dowLabel(c.date), holidayCell(c.date)];
      rows.push([...head, ...common]);
    }
    return { hours, amount };
  };

  // 合計欄の下の足し引き（施設ごとに分けて持ち、kintone の行を体育館・トレーニングルーム別に出す）
  type Adjust = { text: string; hours: HourBuckets; amount: number; note: string; gym: boolean };
  const adjusts: Adjust[] = [];
  // 全額返金: 1 件ずつ
  for (const c of items.filter(isFullRefund)) {
    const refundDay = jstDate(c.refundedAt);
    adjusts.push({
      text: `全額返金（${md(c.date)} ${personName(c)}様）`,
      hours: negHours(splitHours(c.date, c.startTime, c.duration)),
      amount: -toExcl(detailAmount(c)),
      note: `返金日：${refundDay ? md(refundDay) : '不明'}`,
      gym: c.facilityType === 'GYM',
    });
  }
  // 請求書払い: 請求先ごと・施設ごと（受注を別に登録するので kintone の行からは除く）
  const invoiceGroups = new Map<string, KeiriCheckin[]>();
  for (const c of items) {
    if (!inDetail(c) || isFullRefund(c) || !isInvoice(c) || !(detailAmount(c) > 0)) continue;
    const key = `${billingLabel(c)}\t${c.facilityType === 'GYM' ? 'GYM' : 'TRAINING'}`;
    if (!invoiceGroups.has(key)) invoiceGroups.set(key, []);
    invoiceGroups.get(key)!.push(c);
  }
  for (const [key, list] of invoiceGroups) {
    const [name, kind] = key.split('\t');
    const hours: HourBuckets = { ...ZERO_HOURS };
    list.forEach((c) => addHours(hours, splitHours(c.date, c.startTime, c.duration)));
    const dates = list.map((c) => md(c.date)).join('・');
    adjusts.push({
      text: `請求書払い：${name}様 ${dates} ${kind === 'GYM' ? '体育館' : 'トレーニングルーム'}`,
      hours: negHours(hours),
      amount: -list.reduce((s, c) => s + toExcl(detailAmount(c)), 0),
      note: '受注を別に登録',
      gym: kind === 'GYM',
    });
  }
  // 登録料／更新料（月額会員）: その他の売上から（カード払いは決済から自動で入る）
  const fees = otherSales
    .filter((o) => o.location === location && o.date >= first && o.date <= last && FEE_CATEGORIES.includes(o.category))
    .sort((a, b) => a.date.localeCompare(b.date));
  const feeLines = fees.map((o) => ({
    text: `${OTHER_SALE_CATEGORIES[o.category] || o.category}：${feePerson(o)}様 ${md(o.date)}`,
    amount: toExcl(o.amount),
    note: feePayLabel(o.payMethod),
  }));

  const sumAdjust = (gym: boolean | null): { hours: HourBuckets; amount: number } => {
    const hours: HourBuckets = { ...ZERO_HOURS };
    let amount = 0;
    for (const a of adjusts.filter((x) => gym === null || x.gym === gym)) {
      addHours(hours, a.hours);
      amount += a.amount;
    }
    return { hours, amount };
  };
  const pushAdjustRows = () => {
    adjusts.forEach((a) => rows.push(totalRow(a.text, a.hours, a.amount, a.note, true)));
    feeLines.forEach((f) => rows.push(totalRow(f.text, null, f.amount, f.note)));
  };
  const feeTotal = feeLines.reduce((s, f) => s + f.amount, 0);
  const KINTONE = 'kintoneアプリ入力';
  const KINTONE_NOTE = '受注はこの行を入力';

  if (isAsp) {
    const gym = pushGroup(items.filter((c) => c.facilityType === 'GYM'));
    rows.push(totalRow('体育館　合計', gym.hours, gym.amount));
    const tr = pushGroup(items.filter((c) => c.facilityType !== 'GYM'));
    rows.push(totalRow('トレーニングルーム　合計', tr.hours, tr.amount));
    const all: HourBuckets = { ...ZERO_HOURS };
    addHours(all, gym.hours);
    addHours(all, tr.hours);
    rows.push(totalRow(`${locName}　合計`, all, gym.amount + tr.amount));
    pushAdjustRows();
    const kGym = { hours: { ...gym.hours }, amount: gym.amount };
    const aGym = sumAdjust(true);
    addHours(kGym.hours, aGym.hours);
    kGym.amount += aGym.amount;
    const kTr = { hours: { ...tr.hours }, amount: tr.amount };
    const aTr = sumAdjust(false);
    addHours(kTr.hours, aTr.hours);
    kTr.amount += aTr.amount;
    rows.push(totalRow(`${KINTONE}（体育館）`, kGym.hours, kGym.amount));
    rows.push(totalRow(`${KINTONE}（トレーニングルーム）`, kTr.hours, kTr.amount));
    if (feeLines.length > 0) rows.push(totalRow(`${KINTONE}（登録料/更新料）`, null, feeTotal));
    const kAll: HourBuckets = { ...ZERO_HOURS };
    addHours(kAll, kGym.hours);
    addHours(kAll, kTr.hours);
    rows.push(totalRow(`${KINTONE}　合計`, kAll, kGym.amount + kTr.amount + feeTotal, KINTONE_NOTE));
  } else {
    const g = pushGroup(items);
    rows.push(totalRow('合計', g.hours, g.amount));
    pushAdjustRows();
    const a = sumAdjust(null);
    const k: HourBuckets = { ...g.hours };
    addHours(k, a.hours);
    rows.push(totalRow(KINTONE, k, g.amount + a.amount + feeTotal, KINTONE_NOTE));
  }

  return { filename: `${location}_一般明細_${label}.csv`, rows };
};

// 一般明細の備考
const generalNote = (c: KeiriCheckin): string => {
  if (isFullRefund(c)) {
    const d = jstDate(c.refundedAt);
    return `全額返金（返金日：${d ? md(d) : '不明'}）`;
  }
  const parts: string[] = [];
  if (isCancelFee(c)) parts.push(CANCEL_FEE_NOTE);
  if (c.status === 'PAID') {
    if (!(detailAmount(c) > 0)) {
      if (isMonthlyMember(c.memberTypeName)) parts.push('サブスク利用');
    } else if (isInvoice(c)) parts.push('請求書払い');
  }
  return parts.join('・');
};
// 明細の後ろの 3 列: 予約番号・利用人数・会員区分
const detailTail = (c: KeiriCheckin): Row => [
  reservationNo(c),
  c.peopleCount && c.peopleCount > 0 ? c.peopleCount : '',
  c.memberTypeName || '一般',
];
// 請求書払いの請求先: 会員情報の「請求先」、無ければ表示名・氏名
export const billingLabel = (c: KeiriCheckin): string => c.billingName || c.displayName || c.userName || '（請求先なし）';
// 登録料／更新料の種別
export const FEE_CATEGORIES = ['REGISTRATION_FEE', 'RENEWAL_FEE', 'MONTHLY_FEE'];
// 登録料／更新料の名前: 決済から自動で入った行のメモは「会員区分／氏名」
const feePerson = (o: KeiriOtherSale): string => {
  const parts = (o.memo || '').split('／').map((v) => v.trim()).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : '（名前なし）';
};
const feePayLabel = (payMethod?: string): string =>
  /オンライン決済|クレジット|カード/.test(payMethod || '') ? 'カード払い' : payMethod || '';

// 定期利用明細（請求先ごとにまとめる）
// 団体ごとに 体育館 → 体育館合計 →（あれば）トレーニングルーム → トレーニングルーム合計 → 団体 合計。最後に拠点の定期利用合計
export const buildRecurringDetail = (
  checkins: KeiriCheckin[],
  location: LocationId,
  from: string
): KeiriFile => {
  const label = periodLabel(from);
  const locName = LOC_LABEL[location] || getLocationName(location);
  const title = `${locName}　年間定期利用明細　${label}`;
  const header: Row = ['日付', '曜日', '祝日', '団体名', '予約ステータス', '予約内容', '開始', '終了', '平昼(h)', '平夜(h)', '土(h)', '日(h)', '祝(h)', '合計(h)', '通常利用料(税抜)', '割引額(税抜)', '請求額(税抜)', '備考', '予約番号', '利用人数', '会員区分'];

  const { first, last } = monthRange(from);
  const items = checkins
    .filter((c) => c.location === location && isRecurringRow(c) && c.date >= first && c.date <= last)
    .filter((c) => c.status === 'PAID' || c.status === 'CANCELLED');

  // 請求先（無ければ表示名）でグループ化
  const groups = new Map<string, KeiriCheckin[]>();
  for (const c of items) {
    const g = c.billingName || c.displayName || '（団体名なし）';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(c);
  }

  type Sum = { hours: HourBuckets; normal: number; discount: number; billed: number };
  const newSum = (): Sum => ({ hours: { ...ZERO_HOURS }, normal: 0, discount: 0, billed: 0 });
  const addSum = (a: Sum, b: Sum): void => {
    addHours(a.hours, b.hours);
    a.normal += b.normal; a.discount += b.discount; a.billed += b.billed;
  };
  const sumRow = (text: string, s: Sum): Row => {
    const r: Row = new Array(header.length).fill('');
    r[3] = text;
    hourCells(s.hours).forEach((v, i) => (r[8 + i] = v));
    r[14] = s.normal; r[15] = s.discount; r[16] = s.billed;
    return r;
  };

  const rows: Row[] = [[title], header];
  const grand = newSum();
  for (const groupName of Array.from(groups.keys()).sort((a, b) => a.localeCompare(b, 'ja'))) {
    const list = groups.get(groupName)!.sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));
    rows.push([`▶ ${groupName}`]);
    const pushPart = (part: KeiriCheckin[]): Sum => {
      const s = newSum();
      for (const c of part) {
        const paid = c.status === 'PAID';
        const fee = isCancelFee(c);
        // キャンセル料は割引後の請求額に対してかかるので、通常利用料・割引額・時間数は予約完了と同じ見せ方にする
        const counted = paid || fee;
        const buckets = counted ? splitHours(c.date, c.startTime, c.duration) : ZERO_HOURS;
        const normalExcl = counted ? toExcl(c.originalPrice ?? c.totalPrice) : 0;
        const discountExcl = counted ? toExcl((c.memberDiscount ?? 0) + (c.couponDiscount ?? 0)) : 0;
        const billedExcl = toExcl(salesAmount(c));
        addHours(s.hours, buckets);
        s.normal += normalExcl; s.discount += discountExcl; s.billed += billedExcl;
        rows.push([
          c.date,
          dowLabel(c.date),
          holidayCell(c.date),
          personName(c),
          statusLabel(c),
          facilityLabel(c.facilityType),
          c.startTime || '',
          endTimeOf(c.startTime, c.duration),
          numCell(buckets.weekdayDay),
          numCell(buckets.weekdayNight),
          numCell(buckets.sat),
          numCell(buckets.sun),
          numCell(buckets.holiday),
          buckets.total,
          counted ? normalExcl : '',
          counted ? numCell(discountExcl) : '',
          counted ? billedExcl : '',
          fee ? CANCEL_FEE_NOTE : '',
          ...detailTail(c),
        ]);
      }
      return s;
    };
    const group = newSum();
    const gym = pushPart(list.filter((c) => c.facilityType === 'GYM'));
    rows.push(sumRow('体育館合計', gym));
    addSum(group, gym);
    const training = list.filter((c) => c.facilityType !== 'GYM');
    if (training.length > 0) {
      const tr = pushPart(training);
      rows.push(sumRow('トレーニングルーム合計', tr));
      addSum(group, tr);
    }
    rows.push(sumRow(`${groupName}　合計`, group));
    addSum(grand, group);
  }
  rows.push(sumRow(`${locName}　定期利用合計`, grand));

  return { filename: `${location}_定期明細_${label}.csv`, rows };
};

// その他の売上（イベント参加費・登録料・更新料・月会費など）。種別の名前は server-lib/salesCore と同じにする
export const OTHER_SALE_CATEGORIES: Record<string, string> = {
  EVENT_FEE: 'イベント参加費',
  REGISTRATION_FEE: '登録料',
  RENEWAL_FEE: '更新料',
  MONTHLY_FEE: '月会費',
  OTHER: 'その他',
};
export const OTHER_SALE_PAY_METHODS = ['現金', '振込', 'その他'];
export interface KeiriOtherSale {
  id: string;
  date: string;
  location: string;
  category: string;
  amount: number;
  payMethod?: string;
  memo?: string;
}

// ---------------------------------------------------------------- 入金予定明細
// お金が入る（入った）日で並べた明細。集計表の「入金予定明細」と同じ形。
//   ・事前に決済した予約（カード・PayPay）… 決済した日。無料の期間にキャンセルして全額返金した予約は出さない
//   ・管理画面で全額返金した予約 … 決済した日にプラス、返金した日にマイナス（内容「全額返金」）
//   ・キャンセル料 … 決済した日（返金せずにいただいた分）
//   ・一般の請求書払い … 利用日（入金は請求書で確認）
//   ・登録料／更新料・イベント参加費 … 受け取った日（その他の売上）
// 定期団体の請求書払いは、集計表と同じくここには出さない（月次サマリーで予約売上＝入金予定額として扱う）

type PaymentKind = 'GYM' | 'TRAINING' | 'FEE' | 'EVENT' | 'OTHER';
interface PaymentLine {
  date: string; // 売上日付（入金の日）
  kind: PaymentKind;
  dept: string;
  item: string;
  content: string;
  no: string;
  customer: string;
  amount: number; // 税込
  payMethod: string;
  payStatus: string;
  usageDate?: string; // 予約の利用日
  checkinId?: string;
  fullRefund?: boolean; // 全額返金した予約の行（決済のプラスと返金のマイナス）
}

/** ISO → 日本時間の YYYY-MM-DD */
const jstDate = (iso: string | undefined): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return new Date(d.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
};
export const monthRange = (from: string): { first: string; last: string } => {
  const [y, m] = from.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const ym = `${y}-${String(m).padStart(2, '0')}`;
  return { first: `${ym}-01`, last: `${ym}-${String(lastDay).padStart(2, '0')}` };
};
const customerLabel = (c: KeiriCheckin): string => {
  const person = c.userName || '';
  const team = c.displayName || '';
  return person && team && person !== team ? `${person}（${team}）` : person || team;
};

/** その月に入金がある（予定を含む）行。月の判定は from の月 */
export const collectPaymentLines = (
  checkins: KeiriCheckin[],
  otherSales: KeiriOtherSale[],
  location: LocationId,
  from: string
): PaymentLine[] => {
  const { first, last } = monthRange(from);
  const inMonth = (d: string) => d >= first && d <= last;
  const lines: PaymentLine[] = [];
  for (const c of checkins) {
    if (c.location !== location || isRecurringRow(c)) continue;
    if (isFullRefund(c)) {
      const base = {
        kind: (c.facilityType === 'GYM' ? 'GYM' : 'TRAINING') as PaymentKind,
        dept: 'レンタルスペース',
        item: facilityLabel(c.facilityType),
        no: reservationNo(c),
        customer: customerLabel(c),
        payMethod: c.laboraPaymentMethod || 'クレジットカード・PayPay',
        usageDate: c.date,
        checkinId: c.id,
        fullRefund: true,
      };
      const paidDay = jstDate(c.createdAt) || c.date;
      // 返金日が分からないもの（旧システムで返金した分など）は利用日に置く
      const refundDay = jstDate(c.refundedAt) || c.date;
      if (inMonth(paidDay)) lines.push({ ...base, date: paidDay, content: '利用料', amount: c.totalPrice || 0, payStatus: '支払い済み' });
      if (inMonth(refundDay)) lines.push({ ...base, date: refundDay, content: '全額返金', amount: -(c.refundAmount || c.totalPrice || 0), payStatus: c.refundedAt ? '返金済み' : '返金済み（返金日不明）' });
      continue;
    }
    if (paidInOldSystem(c)) continue;
    const amount = salesAmount(c);
    if (!(amount > 0)) continue; // 無料の利用・無料でキャンセルした予約（全額返金）は入金なし
    const invoice = isInvoice(c);
    const date = invoice ? c.date : jstDate(c.createdAt) || c.date;
    if (!inMonth(date)) continue;
    lines.push({
      date,
      kind: c.facilityType === 'GYM' ? 'GYM' : 'TRAINING',
      dept: 'レンタルスペース',
      item: facilityLabel(c.facilityType),
      content: isCancelFee(c) ? 'キャンセル料' : '利用料',
      no: reservationNo(c),
      customer: customerLabel(c),
      amount,
      payMethod: invoice ? '請求書払い' : c.laboraPaymentMethod || 'クレジットカード・PayPay',
      payStatus: invoice ? '請求書で入金確認' : '支払い済み',
      usageDate: c.date,
      checkinId: c.id,
    });
  }
  for (const o of otherSales) {
    if (o.location !== location || !inMonth(o.date)) continue;
    const kind: PaymentKind = o.category === 'EVENT_FEE' ? 'EVENT' : o.category === 'OTHER' ? 'OTHER' : 'FEE';
    lines.push({
      date: o.date,
      kind,
      dept: kind === 'EVENT' ? 'イベント' : kind === 'FEE' ? '会員費' : 'その他',
      item: OTHER_SALE_CATEGORIES[o.category] || o.category,
      content: OTHER_SALE_CATEGORIES[o.category] || o.category,
      no: '-',
      customer: o.memo || '',
      amount: o.amount,
      payMethod: o.payMethod || '',
      payStatus: '支払い済み',
    });
  }
  return lines.sort((a, b) => `${a.date}|${a.no}`.localeCompare(`${b.date}|${b.no}`));
};

const PAYMENT_GROUPS: { kind: PaymentKind; label: string }[] = [
  { kind: 'GYM', label: '体育館　小計' },
  { kind: 'TRAINING', label: 'トレーニングルーム　小計' },
  { kind: 'FEE', label: '登録料/更新料　小計' },
  { kind: 'EVENT', label: 'イベント　小計' },
  { kind: 'OTHER', label: 'その他　小計' },
];

export const buildPaymentDetail = (
  checkins: KeiriCheckin[],
  otherSales: KeiriOtherSale[],
  location: LocationId,
  from: string
): KeiriFile => {
  const label = periodLabel(from);
  const locName = LOC_LABEL[location] || getLocationName(location);
  const lines = collectPaymentLines(checkins, otherSales, location, from);
  const header: Row = ['売上日付', '部門', '品目', '内容', '予約番号', '顧客', '税抜金額', '税込金額', '支払い方法', '支払い状況', '備考'];
  const rows: Row[] = [[`${locName}　${label}　入金予定明細`], header];
  const sumRow = (text: string, list: PaymentLine[]): Row => [
    '', '', '', '', '', text,
    list.reduce((s, l) => s + toExcl(l.amount), 0),
    list.reduce((s, l) => s + l.amount, 0),
    '', '', '',
  ];
  const lineRow = (l: PaymentLine): Row => [
    l.date, l.dept, l.item, l.content, l.no, l.customer, toExcl(l.amount), l.amount, l.payMethod, l.payStatus,
    l.usageDate && l.usageDate !== l.date ? `利用日 ${l.usageDate}` : '',
  ];
  // ASP は集計表と同じく区分ごとに小計を出す。やばせは体育館だけなので、ほかの区分は入金があるときだけ分ける
  const split = location === 'ASP' || lines.some((l) => l.kind !== 'GYM');
  if (split) {
    for (const g of PAYMENT_GROUPS) {
      const list = lines.filter((l) => l.kind === g.kind);
      const always = location === 'ASP' && g.kind !== 'OTHER';
      if (list.length === 0 && !always) continue;
      list.forEach((l) => rows.push(lineRow(l)));
      rows.push(sumRow(g.label, list));
    }
    rows.push(sumRow(`${locName}　合計`, lines));
  } else {
    lines.forEach((l) => rows.push(lineRow(l)));
    rows.push(sumRow('合計', lines));
  }
  return { filename: `${location}_入金予定明細_${label}.csv`, rows };
};

// ---------------------------------------------------------------- 月次サマリー
// 集計表と同じ区分・順番。予約売上＝利用日がその月の予約（明細の合計と同じ）、入金予定額＝入金予定明細の合計。
// 差があるときは、その内訳（前月までに決済した予約／翌月以降に利用する予約の決済）を差異理由に書き出す。
// 定期団体の請求書払い（②⑦）は、予約売上＝入金予定額として扱う。
// 登録料／更新料・イベント（⑤⑥）は予約ではないので、集計表と同じく入金予定額にだけ入る。

const yen = (n: number): string => `${n.toLocaleString('ja-JP')}円`;
const md = (date: string): string => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

export const buildMonthlySummary = (checkins: KeiriCheckin[], from: string, otherSales: KeiriOtherSale[] = []): KeiriFile => {
  const label = periodLabel(from);
  const { first, last } = monthRange(from);
  const inMonth = (d: string) => d >= first && d <= last;
  // 予約売上: 利用日がこの月で、売上に数える予約（予約完了と、キャンセル料をいただいたキャンセル）
  const counted = checkins.filter((c) => inMonth(c.date) && (c.status === 'PAID' || isCancelFee(c)));
  const payLines: Record<string, PaymentLine[]> = {
    YABASE: collectPaymentLines(checkins, otherSales, 'YABASE', from),
    ASP: collectPaymentLines(checkins, otherSales, 'ASP', from),
  };

  type Cat = { no: string; name: string; loc: 'YABASE' | 'ASP'; booked: number; expected: number; reasons: string[] };
  const general = (no: string, name: string, loc: 'YABASE' | 'ASP', kind: 'GYM' | 'TRAINING' | 'ALL'): Cat => {
    const match = (facilityType: string) => kind === 'ALL' || (kind === 'GYM') === (facilityType === 'GYM');
    const list = counted.filter((c) => c.location === loc && !isRecurringRow(c) && match(c.facilityType));
    const lines = payLines[loc].filter((l) => (l.kind === 'GYM' || l.kind === 'TRAINING') && (kind === 'ALL' || l.kind === kind));
    const paidIds = new Set(lines.map((l) => l.checkinId));
    const bookedIds = new Set(list.map((c) => c.id));
    const reasons: string[] = [];
    // 全額返金した予約（予約売上には入らず、入金予定は決済のプラスと返金のマイナス）
    for (const l of lines.filter((x) => x.fullRefund)) {
      reasons.push(`全額返金 #${l.no}/${l.usageDate}/${l.customer}/${l.amount < 0 ? '返金' : '決済'} ${md(l.date)} ${yen(toExcl(l.amount))}`);
    }
    // 利用はこの月だが、入金がこの月ではない（前月までに決済済み）
    for (const c of list) {
      if (salesAmount(c) > 0 && !paidIds.has(c.id) && paidInOldSystem(c)) {
        reasons.push(`旧システムで決済 #${reservationNo(c)}/${c.date}/${personName(c)}/${yen(toExcl(salesAmount(c)))}`);
      } else if (salesAmount(c) > 0 && !paidIds.has(c.id)) {
        reasons.push(`前月までに決済 #${reservationNo(c)}/${c.date}/${personName(c)}/${yen(toExcl(salesAmount(c)))}`);
      }
    }
    // 入金はこの月だが、利用は翌月以降
    for (const l of lines) {
      if (l.checkinId && !l.fullRefund && !bookedIds.has(l.checkinId)) {
        reasons.push(`翌月以降の利用分 #${l.no}/${l.usageDate}/${l.customer}/${yen(toExcl(l.amount))}`);
      }
    }
    for (const c of list) {
      if (isCancelFee(c)) reasons.push(`キャンセル料 ${md(c.date)} ${personName(c)} ${yen(toExcl(salesAmount(c)))}`);
      else if (isInvoice(c) && salesAmount(c) > 0) reasons.push(`請求書払い ${md(c.date)} ${personName(c)} ${yen(toExcl(salesAmount(c)))}（入金は請求書で確認）`);
    }
    return {
      no, name, loc,
      booked: list.reduce((s, c) => s + toExcl(salesAmount(c)), 0),
      expected: lines.reduce((s, l) => s + toExcl(l.amount), 0),
      reasons,
    };
  };
  const recurring = (no: string, name: string, loc: 'YABASE' | 'ASP'): Cat => {
    const list = counted.filter((c) => c.location === loc && isRecurringRow(c));
    const booked = list.reduce((s, c) => s + toExcl(salesAmount(c)), 0);
    const reasons = list
      .filter(isCancelFee)
      .map((c) => `キャンセル料 ${md(c.date)} ${personName(c)} ${yen(toExcl(salesAmount(c)))}`);
    return { no, name, loc, booked, expected: booked, reasons };
  };
  const other = (no: string, name: string, loc: 'YABASE' | 'ASP', kinds: PaymentKind[]): Cat => {
    const lines = payLines[loc].filter((l) => kinds.includes(l.kind));
    return {
      no, name, loc, booked: 0,
      expected: lines.reduce((s, l) => s + toExcl(l.amount), 0),
      reasons: lines.map((l) => `${md(l.date)} ${l.item}　${l.customer}`.trim()),
    };
  };

  const cats: Cat[] = [
    general('①', 'みんなの体育館やばせ　一般利用', 'YABASE', 'ALL'),
    recurring('②', 'みんなの体育館やばせ　年間定期利用（S-01）', 'YABASE'),
    general('③', 'みんなの体育館ASP　一般利用（体育館）', 'ASP', 'GYM'),
    general('④', 'みんなの体育館ASP　一般利用（トレーニングルーム）', 'ASP', 'TRAINING'),
    other('⑤', 'みんなの体育館ASP　登録料/更新料（トレーニングルーム）', 'ASP', ['FEE']),
    other('⑥', 'みんなの体育館ASP　イベント', 'ASP', ['EVENT']),
    recurring('⑦', 'みんなの体育館ASP　年間定期利用（S-01）', 'ASP'),
  ];
  // 集計表に無い区分（やばせの登録料・イベント、種別「その他」）は、入金があった月だけ行を足す
  const extras: Cat[] = [
    other('', 'みんなの体育館やばせ　登録料/更新料・イベント・その他', 'YABASE', ['FEE', 'EVENT', 'OTHER']),
    other('', 'みんなの体育館ASP　その他', 'ASP', ['OTHER']),
  ].filter((c) => c.expected !== 0);
  const all = [...cats, ...extras];

  const catRow = (c: Cat): Row => [c.no, c.name, c.booked, c.expected, c.expected - c.booked, c.reasons.join('\n')];
  const totalRow = (text: string, list: Cat[]): Row => {
    const booked = list.reduce((s, c) => s + c.booked, 0);
    const expected = list.reduce((s, c) => s + c.expected, 0);
    return ['', text, booked, expected, expected - booked, ''];
  };
  const rows: Row[] = [
    [`${label}　月次売上集計サマリー`],
    ['', '区分', '予約売上(税抜)', '入金予定額(税抜)', '差異(予定額－予約)', '差異理由'],
    ...all.map(catRow),
    totalRow('みんなの体育館やばせ　合計', all.filter((c) => c.loc === 'YABASE')),
    totalRow('みんなの体育館ASP　合計', all.filter((c) => c.loc === 'ASP')),
    totalRow('みんなの体育館　総合計', all),
    [],
    ['※ 予約売上は利用日、入金予定額は入金予定明細（決済した日。請求書払いは利用日）で集計しています。差異は 入金予定額－予約売上 で、内訳を差異理由に書き出しています。'],
    ['※ 定期団体の請求書払い（②⑦）は、予約売上＝入金予定額としています。登録料／更新料・イベント（⑤⑥）は入金予定額にだけ入ります。'],
  ];
  return { filename: `月次サマリー_${label}.csv`, rows };
};

// ---------------------------------------------------------------- 決済済み・未利用（前受金）の一覧
// 月末の時点で、決済は済んでいて利用日が翌月以降の予約（前受金の残高の確認用）。両拠点をまとめて出す。
// 決済した日はアプリの決済日時（旧システムから取り込んだ予約は取り込んだ日時）。出力した時点の予約の状態で数える。
export const buildPrepaidList = (checkins: KeiriCheckin[], from: string): KeiriFile => {
  const label = periodLabel(from);
  const { last } = monthRange(from);
  const items = checkins
    .filter((c) => !isInvoice(c) && c.date > last)
    .filter((c) => (c.status === 'PAID' || isCancelFee(c)) && salesAmount(c) > 0)
    .filter((c) => {
      if (paidInOldSystem(c)) return true; // 切替前に旧システムで決済済み
      const paid = jstDate(c.createdAt);
      return !!paid && paid <= last;
    })
    .sort((a, b) => `${a.location}|${a.date}|${a.startTime}`.localeCompare(`${b.location}|${b.date}|${b.startTime}`));
  const header: Row = ['拠点', '決済日', '利用日', '開始', '予約内容', '予約番号', '顧客', '会員区分', '税抜金額', '税込金額', '支払い方法', '備考'];
  const rows: Row[] = [[`${label}末　決済済み・未利用の予約（前受金）`], header];
  const sumRow = (text: string, list: KeiriCheckin[]): Row => [
    '', '', '', '', '', '', text, '',
    list.reduce((s, c) => s + toExcl(salesAmount(c)), 0),
    list.reduce((s, c) => s + salesAmount(c), 0),
    '', '',
  ];
  for (const loc of ['YABASE', 'ASP'] as LocationId[]) {
    const list = items.filter((c) => c.location === loc);
    for (const c of list) {
      rows.push([
        LOC_LABEL[loc] || loc,
        paidInOldSystem(c) ? '' : jstDate(c.createdAt),
        c.date,
        c.startTime || '',
        facilityLabel(c.facilityType),
        reservationNo(c),
        customerLabel(c),
        c.memberTypeName || '一般',
        toExcl(salesAmount(c)),
        salesAmount(c),
        c.laboraPaymentMethod || 'クレジットカード・PayPay',
        [paidInOldSystem(c) ? '旧システムで決済' : '', isCancelFee(c) ? 'キャンセル料' : ''].filter(Boolean).join('・'),
      ]);
    }
    rows.push(sumRow(`${LOC_LABEL[loc] || loc}　合計`, list));
  }
  rows.push(sumRow('総合計', items));
  return { filename: `決済済み未利用_${label}末.csv`, rows };
};
