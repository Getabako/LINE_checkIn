// LaBOLA の予約一覧（11月利用分）を、アプリの取り込み・経理用CSVと同じ決まりで計算する
import fs from 'node:fs';
import * as holidayJpModule from '@holiday-jp/holiday_jp';
import { buildGeneralDetail, buildRecurringDetail, buildMonthlySummary, isRecurringMember } from '../src/features/admin/keiriCsv';
const holidayJp: any = (holidayJpModule as any).default ?? holidayJpModule;
const DIR = process.argv[2];
const MONTH = '2026-11';

function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cur = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (ch !== '\r') cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
const load = (f: string) => { const r = parseCsv(fs.readFileSync(`${DIR}/in/${f}`, 'utf8')); const h = r[0]; return r.slice(1).filter((x) => x.length > 1).map((x) => Object.fromEntries(h.map((k, i) => [k, x[i] ?? '']))); };

// 本番の料金表・会員区分（2026-12-09 に本番 DB から読み取り）
const PRICE: any = {"ASP":{"GYM":{"WEEKDAY":{"DAYTIME":2200,"EVENING":2750},"WEEKEND":{"DAYTIME":2750,"EVENING":2750}},"TRAINING_PRIVATE":{"WEEKDAY":{"ALLDAY":2200},"WEEKEND":{"ALLDAY":2200}},"TRAINING_SHARED":{"WEEKDAY":{"ALLDAY":550},"WEEKEND":{"ALLDAY":550}}},"YABASE":{"GYM":{"WEEKDAY":{"DAYTIME":1650,"EVENING":2200},"WEEKEND":{"DAYTIME":2200,"EVENING":2200}}}};
const TYPES: Record<string, any> = {
  'S-01': { name: 'S-01（定期）', discountType: 'FIXED_PER_HOUR', discountValue: 275 },
  'TR-00': { name: 'TR-00', discountType: 'FREE', discountValue: 0 },
  'TR-01': { name: 'TR-01', discountType: 'NONE', discountValue: 0 },
  OTHER: { name: 'その他', discountType: 'PERCENTAGE', discountValue: 30 },
  STUDENT: { name: 'マンスリーサブスク会員', discountType: 'NONE', gymDiscountType: 'NONE', gymDiscountValue: 0, trainingDiscountType: 'FREE', trainingDiscountValue: 0 },
};
// server-lib/laboraImport.ts と同じ
const facilityTypeOf = (c: string) => c.includes('トレーニング') ? (c.includes('相席') ? 'TRAINING_SHARED' : 'TRAINING_PRIVATE') : c.includes('体育館') ? 'GYM' : null;
const memberCodeOf = (v0: string) => { const v = (v0 || '').trim(); if (v === 'S-01') return 'S-01'; if (v === 'TR-00' || v === 'T-00') return 'TR-00'; if (v === 'TR-01' || v === 'T-01') return 'TR-01'; if (v === 'その他') return 'OTHER'; if (v === '学生会員') return 'STUDENT'; return 'GENERAL'; };
function computePrice(location: string, facilityType: string, date: string, start: number, duration: number, memberType: any) {
  const prices = PRICE[location]?.[facilityType];
  if (!prices) return { original: 0, total: 0 };
  const d = new Date(`${date}T00:00:00+09:00`);
  const jstDay = new Date(d.getTime() + 9 * 3600e3).getUTCDay();
  const weekend = jstDay === 0 || jstDay === 6 || holidayJp.isHoliday(new Date(`${date}T12:00:00+09:00`));
  const day = prices[weekend ? 'WEEKEND' : 'WEEKDAY'];
  let original = 0;
  for (let i = 0; i < duration; i++) original += 'ALLDAY' in day ? day.ALLDAY : day[start + i < 17 ? 'DAYTIME' : 'EVENING'];
  let discount = 0;
  if (memberType) {
    const isGym = facilityType === 'GYM';
    const fs_ = isGym ? memberType.gymDiscountType : memberType.trainingDiscountType;
    const type = !isGym && memberType.monthlyCoversTraining ? 'FREE' : (fs_ || memberType.discountType || 'NONE');
    const value = Number(fs_ ? (isGym ? memberType.gymDiscountValue : memberType.trainingDiscountValue) : memberType.discountValue) || 0;
    if (type === 'FREE') discount = original;
    else if (type === 'PERCENTAGE') discount = Math.floor(original * (value / 100));
    else if (type === 'FIXED_PER_HOUR') discount = Math.min(original, Math.abs(value) * duration);
  }
  return { original, total: Math.max(0, original - discount) };
}
const hourOf = (t: string) => parseInt(String(t).split(':')[0], 10);

const out: any = { rows: [], files: {} };
const checkins: any[] = [];
for (const [location, file] of [['ASP', 'asp_yoyaku_list_detail_2026-12-01_10-17-53.utf8.csv'], ['YABASE', 'yabase_yoyaku_list_detail_2026-12-01_10-18-50.utf8.csv']] as const) {
  for (const r of load(file)) {
    const date = r['日付'].replace(/\//g, '-');
    if (!date.startsWith(MONTH)) continue;
    const base: any = { location, no: r['予約番号'], content: r['予約内容'], date, start: r['開始時間'], end: r['終了時間'], status: r['予約ステータス'], payStatus: r['入金ステータス'], refundStatus: r['払戻し金ステータス'], plan: r['料金プラン'], amount: r['金額'], refund: r['払戻し金'], payMethod: r['支払い方法'], customerType: r['顧客タイプ'], customerNumber: r['会員番号'], name: r['名前'], team: r['表示名／チーム名'], note: r['備考'], memo: r['メモ'], people: r['利用人数'] };
    if (r['予約ステータス'].trim() === '予約完了') {
      const facilityType = facilityTypeOf(r['予約内容'])!;
      const start = hourOf(r['開始時間']); const duration = hourOf(r['終了時間']) - start;
      const code = memberCodeOf(r['顧客タイプ']);
      const memberType = code === 'GENERAL' ? undefined : TYPES[code];
      const paidByCard = (r['支払い方法'] || '').includes('クレジット');
      const price = computePrice(location, facilityType, date, start, duration, memberType);
      const cardAmount = Number(String(r['金額'] || '').replace(/[^0-9]/g, '')) || 0;
      const totalPrice = paidByCard && cardAmount > 0 ? cardAmount : price.total;
      const c = {
        id: `${location}-${r['予約番号']}`, location, facilityType, date, startTime: `${String(start).padStart(2, '0')}:00`, duration,
        totalPrice, originalPrice: paidByCard && cardAmount > 0 ? cardAmount : price.original,
        memberDiscount: paidByCard ? 0 : Math.max(0, price.original - price.total), couponDiscount: 0,
        memberTypeName: memberType?.name || null, status: 'PAID', isInvoicePayment: !paidByCard,
        displayName: (r['表示名／チーム名'] || r['名前']).trim(),
      };
      checkins.push(c);
      const recurring = isRecurringMember(c.memberTypeName);
      const f = recurring ? buildRecurringDetail([c as any], location as any, `${MONTH}-01`) : buildGeneralDetail([c as any], location as any, `${MONTH}-01`);
      const header = f.rows[1]; const row = recurring ? f.rows[3] : f.rows[2];
      base.app = { ...c, memberCode: code, recurring, cells: Object.fromEntries(header.map((k: any, i: number) => [k, row[i]])) };
    }
    // キャンセル料: LaBOLA では「キャンセル」なのに「支払い済み」で金額が残っている予約（返金していない＝キャンセル料 100%）。
    // アプリでは、利用開始の 24 時間前を過ぎたキャンセルが status=CANCELLED・cancelFee=利用料 になり、利用日の売上に数える。
    // #2214 は動作確認用のダミー予約（集計表でも 0 円に直してある）なので除く
    const paidAmount = Number(String(r['金額'] || '').replace(/[^0-9]/g, '')) || 0;
    if (r['予約ステータス'].trim() === 'キャンセル' && r['入金ステータス'].trim() === '支払い済み' && paidAmount > 0 && !(location === 'ASP' && r['予約番号'] === '2214')) {
      const start = hourOf(r['開始時間']);
      const code = memberCodeOf(r['顧客タイプ']);
      const c = {
        id: `${location}-${r['予約番号']}`, location, facilityType: facilityTypeOf(r['予約内容'])!, date, startTime: `${String(start).padStart(2, '0')}:00`, duration: hourOf(r['終了時間']) - start,
        totalPrice: paidAmount, originalPrice: paidAmount, memberDiscount: 0, couponDiscount: 0, cancelFee: paidAmount,
        memberTypeName: code === 'GENERAL' ? null : TYPES[code]?.name || null, status: 'CANCELLED', isInvoicePayment: false,
        displayName: (r['表示名／チーム名'] || r['名前']).trim(),
      };
      checkins.push(c);
      base.app = { ...c, memberCode: code, recurring: isRecurringMember(c.memberTypeName), cancelFee: paidAmount };
    }
    out.rows.push(base);
  }
}
for (const loc of ['ASP', 'YABASE'] as const) {
  out.files[`${loc}_一般`] = buildGeneralDetail(checkins, loc, `${MONTH}-01`).rows;
  out.files[`${loc}_定期`] = buildRecurringDetail(checkins, loc, `${MONTH}-01`).rows;
}
out.files['月次サマリー'] = buildMonthlySummary(checkins, `${MONTH}-01`, []).rows;
out.sales = { ASP: load('asp_sales_2026-12-01_10-18-11.utf8.csv'), YABASE: load('yabase_sales_2026-12-01_10-19-05.utf8.csv') };
fs.writeFileSync(`${DIR}/app.json`, JSON.stringify(out, null, 1));
for (const r of out.files['月次サマリー']) console.log(r.join(' | '));
console.log('rows', out.rows.length, 'paid', checkins.length);
