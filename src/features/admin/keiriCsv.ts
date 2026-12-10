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
  displayName?: string;
  isInvoicePayment?: boolean;
};

// キャンセル料をいただいた予約（利用開始の 24 時間前を過ぎてからのキャンセル）。数え方は server-lib/salesCore と同じにする
const isCancelFee = (c: KeiriCheckin): boolean => c.status === 'CANCELLED' && (c.cancelFee ?? 0) > 0;
// 売上に数える金額（税込）: 予約完了は利用料、キャンセル料をいただいた予約はキャンセル料、それ以外は 0
const salesAmount = (c: KeiriCheckin): number =>
  c.status === 'PAID' ? c.totalPrice || 0 : isCancelFee(c) ? c.cancelFee || 0 : 0;
const CANCEL_FEE_NOTE = 'キャンセル料';
const CANCEL_FEE_SUBTOTAL = 'キャンセル料　小計（上記合計に含む）';

const WEEKDAY_LABELS = ['日', '月', '火', '水', '木', '金', '土'];

// 平日 昼/夜 の境界（ASP・やばせ共通で 17:00）
const DAY_NIGHT_BOUNDARY = 17;

// 税込 → 税抜（消費税10%）
const toExcl = (taxIncluded: number): number => Math.round((taxIncluded || 0) / 1.1);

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
    case 'TRAINING_PRIVATE':
      return 'トレーニングルーム（貸切）予約';
    case 'TRAINING_SHARED':
      return 'トレーニングルーム（相席）予約';
    default:
      return facilityType;
  }
};

// ASP一般明細の「区分」列
const facilityCategory = (facilityType: string): string =>
  facilityType === 'GYM' ? '体育館' : 'トレーニングルーム';

// 予約ステータス → 日本語
const statusLabel = (status: string): string => {
  switch (status) {
    case 'PAID':
      return '予約完了';
    case 'CANCELLED':
      return 'キャンセル';
    case 'PENDING':
      return '未決済';
    default:
      return status;
  }
};

// 利用時間を 平昼/平夜/土/日/祝 に時間単位で振り分け（祝日は曜日より優先）
interface HourBuckets {
  weekdayDay: number; // 平昼
  weekdayNight: number; // 平夜
  sat: number; // 土
  sun: number; // 日
  holiday: number; // 祝
  total: number; // 合計
}
const splitHours = (dateStr: string, startTime: string, duration: number): HourBuckets => {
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

// 数値セル：0 は空欄（Excelの見た目に合わせる）
const numCell = (n: number): string | number => (n > 0 ? Math.round(n * 100) / 100 : '');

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
export const buildGeneralDetail = (
  checkins: KeiriCheckin[],
  location: LocationId,
  from: string
): KeiriFile => {
  const isAsp = location === 'ASP';
  const label = periodLabel(from);
  const locName = getLocationName(location);
  const title = isAsp
    ? `${locName}　一般利用明細（体育館・トレーニングルーム）　${label}`
    : `${locName}　一般利用明細　${label}`;
  const header: Row = isAsp
    ? ['日付', '曜日', '祝日', '区分', '予約ステータス', '予約内容', '名前', '開始', '終了', '平昼(h)', '平夜(h)', '土(h)', '日(h)', '祝(h)', '合計(h)', '合計金額(税抜)', '備考']
    : ['日付', '曜日', '祝日', '予約ステータス', '予約内容', '名前', '開始', '終了', '平昼(h)', '平夜(h)', '土(h)', '日(h)', '祝(h)', '合計(h)', '合計金額(税抜)', '備考'];

  const items = checkins
    .filter((c) => c.location === location && !isRecurringMember(c.memberTypeName))
    .filter((c) => c.status === 'PAID' || c.status === 'CANCELLED')
    .sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));

  const rows: Row[] = [[title], header];
  let sumExcl = 0;
  let feeExcl = 0;
  for (const c of items) {
    const paid = c.status === 'PAID';
    const fee = isCancelFee(c);
    // キャンセルした予約は利用していないので時間数は 0。キャンセル料をいただいた分だけ金額に出す
    const buckets = paid ? splitHours(c.date, c.startTime, c.duration) : { weekdayDay: 0, weekdayNight: 0, sat: 0, sun: 0, holiday: 0, total: 0 };
    const amountExcl = toExcl(salesAmount(c));
    sumExcl += amountExcl;
    if (fee) feeExcl += amountExcl;
    const note = [fee ? CANCEL_FEE_NOTE : '', c.isInvoicePayment ? '請求書払い' : ''].filter(Boolean).join('・');
    const common: Row = [
      statusLabel(c.status),
      facilityLabel(c.facilityType),
      c.displayName || '',
      c.startTime || '',
      endTimeOf(c.startTime, c.duration),
      numCell(buckets.weekdayDay),
      numCell(buckets.weekdayNight),
      numCell(buckets.sat),
      numCell(buckets.sun),
      numCell(buckets.holiday),
      numCell(buckets.total),
      amountExcl,
      note,
    ];
    const head: Row = isAsp
      ? [c.date, dowLabel(c.date), holidayCell(c.date), facilityCategory(c.facilityType)]
      : [c.date, dowLabel(c.date), holidayCell(c.date)];
    rows.push([...head, ...common]);
  }
  // 合計行
  const totalCols = isAsp ? 15 : 14; // 合計金額列の手前までの列数
  const totalRow: Row = new Array(totalCols).fill('');
  totalRow[0] = '合計';
  totalRow.push(sumExcl, '');
  rows.push(totalRow);
  // キャンセル料の小計（上の合計の内数）
  const feeRow: Row = new Array(totalCols).fill('');
  feeRow[0] = CANCEL_FEE_SUBTOTAL;
  feeRow.push(feeExcl, '');
  rows.push(feeRow);

  return { filename: `${location}_一般明細_${label}.csv`, rows };
};

// 定期利用明細（団体名でグルーピング）
export const buildRecurringDetail = (
  checkins: KeiriCheckin[],
  location: LocationId,
  from: string
): KeiriFile => {
  const label = periodLabel(from);
  const locName = getLocationName(location);
  const title = `${locName}　年間定期利用明細　${label}`;
  const header: Row = ['日付', '曜日', '祝日', '団体名', '予約ステータス', '予約内容', '開始', '終了', '平昼(h)', '平夜(h)', '土(h)', '日(h)', '祝(h)', '合計(h)', '通常利用料(税抜)', '割引額(税抜)', '請求額(税抜)', '備考'];

  const items = checkins
    .filter((c) => c.location === location && isRecurringMember(c.memberTypeName))
    .filter((c) => c.status === 'PAID' || c.status === 'CANCELLED');

  // 団体名（displayName）でグループ化
  const groups = new Map<string, KeiriCheckin[]>();
  for (const c of items) {
    const g = c.displayName || '（団体名なし）';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(c);
  }

  const rows: Row[] = [[title], header];
  let grandBilled = 0;
  let grandFee = 0;
  for (const groupName of Array.from(groups.keys()).sort((a, b) => a.localeCompare(b, 'ja'))) {
    const list = groups.get(groupName)!.sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));
    rows.push([`▶ ${groupName}`]);
    let groupBilled = 0;
    for (const c of list) {
      const paid = c.status === 'PAID';
      const buckets = paid ? splitHours(c.date, c.startTime, c.duration) : { weekdayDay: 0, weekdayNight: 0, sat: 0, sun: 0, holiday: 0, total: 0 };
      const fee = isCancelFee(c);
      // キャンセル料は割引後の請求額に対してかかるので、通常利用料・割引額は予約完了と同じ見せ方にする
      const counted = paid || fee;
      const normalExcl = counted ? toExcl(c.originalPrice ?? c.totalPrice) : 0;
      const discountExcl = counted ? toExcl((c.memberDiscount ?? 0) + (c.couponDiscount ?? 0)) : 0;
      const billedExcl = toExcl(salesAmount(c));
      groupBilled += billedExcl;
      if (fee) grandFee += billedExcl;
      rows.push([
        c.date,
        dowLabel(c.date),
        holidayCell(c.date),
        groupName,
        statusLabel(c.status),
        facilityLabel(c.facilityType),
        c.startTime || '',
        endTimeOf(c.startTime, c.duration),
        numCell(buckets.weekdayDay),
        numCell(buckets.weekdayNight),
        numCell(buckets.sat),
        numCell(buckets.sun),
        numCell(buckets.holiday),
        numCell(buckets.total),
        normalExcl,
        discountExcl,
        billedExcl,
        [fee ? CANCEL_FEE_NOTE : '', c.isInvoicePayment ? '請求書払い' : ''].filter(Boolean).join('・'),
      ]);
    }
    // 団体小計
    const subtotal: Row = new Array(16).fill('');
    subtotal[3] = `${groupName} 小計`;
    subtotal.push(groupBilled, '');
    rows.push(subtotal);
    grandBilled += groupBilled;
  }
  // 総合計
  const grand: Row = new Array(16).fill('');
  grand[3] = '合計';
  grand.push(grandBilled, '');
  rows.push(grand);
  // キャンセル料の小計（上の合計の内数）
  const feeRow: Row = new Array(16).fill('');
  feeRow[3] = CANCEL_FEE_SUBTOTAL;
  feeRow.push(grandFee, '');
  rows.push(feeRow);

  return { filename: `${location}_定期明細_${label}.csv`, rows };
};

// 月次サマリー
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

/** その他の売上の明細（計上日順）。経理用CSVの一括出力に付ける */
export const buildOtherSalesDetail = (otherSales: KeiriOtherSale[], from: string): KeiriFile => {
  const label = periodLabel(from);
  const sorted = [...otherSales].sort((a, b) => `${a.date}|${a.location}|${a.id}`.localeCompare(`${b.date}|${b.location}|${b.id}`));
  const rows: Row[] = [
    [`${label}　その他の売上 明細`],
    ['計上日', '拠点', '種別', '受け取り方法', 'メモ', '金額(税込)', '金額(税抜)'],
    ...sorted.map((o): Row => [
      o.date,
      o.location === 'ASP' ? 'みんなの体育館ASP' : o.location === 'YABASE' ? 'みんなの体育館やばせ' : o.location,
      OTHER_SALE_CATEGORIES[o.category] || o.category,
      o.payMethod || '',
      o.memo || '',
      o.amount,
      toExcl(o.amount),
    ]),
    ['合計', '', '', '', '', sorted.reduce((s, o) => s + o.amount, 0), sorted.reduce((s, o) => s + toExcl(o.amount), 0)],
  ];
  return { filename: `その他の売上明細_${label}.csv`, rows };
};

export const buildMonthlySummary = (checkins: KeiriCheckin[], from: string, otherSales: KeiriOtherSale[] = []): KeiriFile => {
  const label = periodLabel(from);
  // 予約完了と、キャンセル料をいただいたキャンセルを数える（明細の合計と同じ）
  const paidOnly = checkins.filter((c) => c.status === 'PAID' || isCancelFee(c));
  const sumExcl = (pred: (c: KeiriCheckin) => boolean): number =>
    paidOnly.filter(pred).reduce((s, c) => s + toExcl(salesAmount(c)), 0);

  const yabaseGeneral = sumExcl((c) => c.location === 'YABASE' && !isRecurringMember(c.memberTypeName));
  const yabaseRecurring = sumExcl((c) => c.location === 'YABASE' && isRecurringMember(c.memberTypeName));
  const aspGymGeneral = sumExcl((c) => c.location === 'ASP' && c.facilityType === 'GYM' && !isRecurringMember(c.memberTypeName));
  const aspTrainGeneral = sumExcl((c) => c.location === 'ASP' && c.facilityType !== 'GYM' && !isRecurringMember(c.memberTypeName));
  const aspRecurring = sumExcl((c) => c.location === 'ASP' && isRecurringMember(c.memberTypeName));

  // その他の売上（イベント参加費・登録料など。スタッフが入力したもの）。税抜は 1 件ごとに四捨五入
  const otherExcl = (loc: string, category?: string): number =>
    otherSales
      .filter((o) => o.location === loc && (!category || o.category === category))
      .reduce((s, o) => s + toExcl(o.amount), 0);
  const yabaseOther = otherExcl('YABASE');
  const aspOther = otherExcl('ASP');
  const otherNote = '管理画面で入力した売上（受け取った日で計上）';
  const otherBreakdown: Row[] = [];
  for (const [loc, name] of [['YABASE', 'みんなの体育館やばせ'], ['ASP', 'みんなの体育館ASP']] as const) {
    for (const [key, catName] of Object.entries(OTHER_SALE_CATEGORIES)) {
      const v = otherExcl(loc, key);
      if (v !== 0) otherBreakdown.push([`　内訳 ${name} ${catName}`, v, v, 0, '']);
    }
  }

  const yabaseTotal = yabaseGeneral + yabaseRecurring + yabaseOther;
  const aspTotal = aspGymGeneral + aspTrainGeneral + aspRecurring + aspOther;
  const grand = yabaseTotal + aspTotal;

  // 自作システムでは予約日＝決済日（即時キャプチャ）のため、予約売上＝入金予定額で差異は発生しない
  const note = '予約日＝決済日（即時決済）のため差異なし';
  const rows: Row[] = [
    [`${label}　月次売上集計サマリー`],
    ['区分', '予約売上(税抜)', '入金予定額(税抜)', '差異(予定額－予約)', '差異理由'],
    ['① みんなの体育館やばせ 一般利用', yabaseGeneral, yabaseGeneral, 0, note],
    ['② みんなの体育館やばせ 年間定期利用', yabaseRecurring, yabaseRecurring, 0, note],
    ['③ みんなの体育館ASP 一般利用（体育館）', aspGymGeneral, aspGymGeneral, 0, note],
    ['④ みんなの体育館ASP 一般利用（トレーニングルーム）', aspTrainGeneral, aspTrainGeneral, 0, note],
    ['⑤ みんなの体育館ASP 年間定期利用', aspRecurring, aspRecurring, 0, note],
    ['⑥ みんなの体育館やばせ その他の売上（イベント参加費・登録料など）', yabaseOther, yabaseOther, 0, otherNote],
    ['⑦ みんなの体育館ASP その他の売上（イベント参加費・登録料など）', aspOther, aspOther, 0, otherNote],
    ...otherBreakdown,
    ['みんなの体育館やばせ 合計', yabaseTotal, yabaseTotal, 0, ''],
    ['みんなの体育館ASP 合計', aspTotal, aspTotal, 0, ''],
    ['みんなの体育館 総合計', grand, grand, 0, ''],
    [],
    ['※ 自作システムのため Labora CSV の手動変換は不要。予約データから直接集計しています。'],
    ['※ イベント参加費・登録料/更新料・月会費は本システムで決済していないため、管理画面の売上タブ「その他の売上」に入力した分を ⑥⑦ に計上しています。同じ金額が売上タブ・RPA用CSVにも出ます。'],
  ];
  return { filename: `月次サマリー_${label}.csv`, rows };
};
