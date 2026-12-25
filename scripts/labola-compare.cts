// LaBOLA の予約一覧（1 か月分）を、アプリの取り込み・経理用CSVと同じ決まりで計算し、経理用CSVの 7 つの表を作る。
// 先方の売上集計表と突き合わせて、アプリの出力が同じ数字になるかを確かめるためのもの（DB には触らない）。
//   npx tsx scripts/labola-compare.cts <作業フォルダ> [YYYY-MM]
//   作業フォルダ/in/ に LaBOLA の予約一覧（UTF-8 に直した asp_yoyaku_*.csv / yabase_yoyaku_*.csv）と、
//   あれば billing.json（{"ASP:00280": "請求先の名前", ...}）、
//   refunds.json（全額返金した予約 {"YABASE:2236": "返金日 YYYY-MM-DD（分からなければ空）"}）、
//   LaBOLA の売上一覧（asp_sales_*.csv / yabase_sales_*.csv。会員費＝登録料／更新料を「その他の売上」として読む）を置く。
//   結果は 作業フォルダ/app.json
import fs from 'node:fs';
import * as holidayJpModule from '@holiday-jp/holiday_jp';
import { buildGeneralDetail, buildRecurringDetail, buildPaymentDetail, buildMonthlySummary, buildPrepaidList } from '../src/features/admin/keiriCsv';
import { buildKintoneCsv, encodeShiftJis } from '../src/features/admin/kintoneCsv';
const holidayJp: any = (holidayJpModule as any).default ?? holidayJpModule;
const DIR = process.argv[2];
const MONTH = process.argv[3] || '2026-11';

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
const findFile = (prefix: string, kind = 'yoyaku') => fs.readdirSync(`${DIR}/in`).find((f) => f.startsWith(prefix) && f.includes(kind));
const readJson = (f: string) => (fs.existsSync(`${DIR}/in/${f}`) ? JSON.parse(fs.readFileSync(`${DIR}/in/${f}`, 'utf8')) : {});
const BILLING: Record<string, string> = readJson('billing.json');
// LaBOLA では「予約完了・支払い済み」のまま、決済会社の画面で全額返金した予約
const REFUNDS: Record<string, string> = readJson('refunds.json');

// 本番の料金表・会員区分（2026-12-10 時点。S-01 の割引は体育館だけ、マンスリーサブスク会員はトレーニングルーム無料）
const PRICE: any = {"ASP":{"GYM":{"WEEKDAY":{"DAYTIME":2200,"EVENING":2750},"WEEKEND":{"DAYTIME":2750,"EVENING":2750}},"TRAINING_PRIVATE":{"WEEKDAY":{"ALLDAY":2200},"WEEKEND":{"ALLDAY":2200}},"TRAINING_SHARED":{"WEEKDAY":{"ALLDAY":550},"WEEKEND":{"ALLDAY":550}}},"YABASE":{"GYM":{"WEEKDAY":{"DAYTIME":1650,"EVENING":2200},"WEEKEND":{"DAYTIME":2200,"EVENING":2200}}}};
const TYPES: Record<string, any> = {
  'S-01': { name: 'S-01（定期）', discountType: 'FIXED_PER_HOUR', discountValue: 275, gymDiscountType: 'FIXED_PER_HOUR', gymDiscountValue: 275, trainingDiscountType: 'NONE', trainingDiscountValue: 0 },
  'TR-00': { name: 'TR-00', discountType: 'FREE', discountValue: 0 },
  'TR-01': { name: 'TR-01', discountType: 'NONE', discountValue: 0 },
  OTHER: { name: 'その他', discountType: 'PERCENTAGE', discountValue: 30 },
  STUDENT: { name: 'マンスリーサブスク会員', discountType: 'NONE', gymDiscountType: 'NONE', gymDiscountValue: 0, trainingDiscountType: 'FREE', trainingDiscountValue: 0 },
};
// ここから下の 3 つは server-lib/laboraImport.ts と同じ決まり
const facilityTypeOf = (c: string) => c.includes('トレーニング') ? (c.includes('相席') ? 'TRAINING_SHARED' : 'TRAINING_PRIVATE') : c.includes('体育館') ? 'GYM' : null;
const memberCodeOf = (v0: string) => { const v = (v0 || '').trim(); if (v === 'S-01') return 'S-01'; if (v === 'TR-00' || v === 'T-00') return 'TR-00'; if (v === 'TR-01' || v === 'T-01') return 'TR-01'; if (v === 'その他') return 'OTHER'; if (v === '学生会員' || v === 'マンスリーサブスク会員') return 'STUDENT'; return 'GENERAL'; };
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
// 「2026年11月09日 21:28」→ ISO（日本時間）
const isoOf = (s: string) => { const m = /(\d{4})年(\d{1,2})月(\d{1,2})日\s*(\d{1,2}):(\d{2})/.exec(s || ''); return m ? new Date(`${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}T${m[4].padStart(2, '0')}:${m[5]}:00+09:00`).toISOString() : ''; };

const checkins: any[] = [];
for (const [location, prefix] of [['ASP', 'asp_'], ['YABASE', 'yabase_']] as const) {
  for (const r of load(findFile(prefix)!)) {
    const date = r['日付'].replace(/\//g, '-');
    const status = r['予約ステータス'].trim();
    // 削除した予約はアプリに残らない（管理画面の削除は行ごと消える）
    if (status !== '予約完了' && status !== 'キャンセル') continue;
    const facilityType = facilityTypeOf(r['予約内容'])!;
    const start = hourOf(r['開始時間']); const duration = hourOf(r['終了時間']) - start;
    const code = memberCodeOf(r['顧客タイプ']);
    const memberType = code === 'GENERAL' ? undefined : TYPES[code];
    // カード決済ができず銀行振込に切り替えて、もう入金済みの予約（11月は ASP 11/1 樹様）は、請求書払いではなく支払い済みとして扱う
    // （経理はふだんどおり受注に入れる。新システムでは決済が通らないと予約が成立しないので起きない）
    const prepaid = /クレジット|PayPay/i.test(r['支払い方法'] || '') || (/銀行振込/.test(r['支払い方法'] || '') && r['入金ステータス'].trim() === '支払い済み');
    const price = computePrice(location, facilityType, date, start, duration, memberType);
    const paidAmount = Number(String(r['金額'] || '').replace(/[^0-9]/g, '')) || 0;
    const useCard = prepaid && paidAmount > 0;
    const totalPrice = useCard ? paidAmount : price.total;
    // キャンセル料: LaBOLA で「キャンセル」なのに「支払い済み」で金額が残っている予約（返金していない＝100%）。
    // アプリでは、利用開始の 24 時間前を過ぎたキャンセルが status=CANCELLED・cancelFee=利用料 になる
    // #2214（ASP）は動作確認用のダミー予約で、集計表でも 0 円に直してあるので料金なしにする
    const dummy = location === 'ASP' && r['予約番号'] === '2214';
    const fee = status === 'キャンセル' && r['入金ステータス'].trim() === '支払い済み' && !dummy ? paidAmount : 0;
    const refundKey = `${location}:${r['予約番号']}`;
    const refunded = status === '予約完了' && refundKey in REFUNDS;
    checkins.push({
      id: `${location}-${r['予約番号']}`, laboraReservationNo: r['予約番号'], location, facilityType, date,
      startTime: `${String(start).padStart(2, '0')}:00`, duration,
      totalPrice, originalPrice: useCard ? paidAmount : price.original,
      memberDiscount: useCard ? 0 : Math.max(0, price.original - price.total), couponDiscount: 0,
      memberTypeName: memberType?.name || null,
      status: status === '予約完了' && !refunded ? 'PAID' : 'CANCELLED', cancelFee: fee,
      // 管理画面の「全額返金」と同じ形（キャンセル・キャンセル料 0・返金額・返金日）
      ...(refunded ? { refundByAdmin: true, refundAmount: totalPrice, refundedAt: REFUNDS[refundKey] ? new Date(`${REFUNDS[refundKey]}T12:00:00+09:00`).toISOString() : '' } : {}),
      peopleCount: Number(r['利用人数']) || null,
      isInvoicePayment: !prepaid, paymentMethod: prepaid ? 'LABOLA_CARD' : 'INVOICE', laboraPaymentMethod: r['支払い方法'] || '',
      displayName: (r['表示名／チーム名'] || r['名前']).trim(), userName: r['名前'].trim(),
      billingName: BILLING[`${location}:${r['会員番号']}`] || '',
      createdAt: isoOf(r['受付日時']),
    });
  }
}
// 登録料／更新料（LaBOLA の売上一覧の「会員費」）。アプリでは月額の決済から自動で「その他の売上」に入る
const otherSales: any[] = [];
for (const [location, prefix] of [['ASP', 'asp_'], ['YABASE', 'yabase_']] as const) {
  const f = findFile(prefix, 'sales');
  if (!f) continue;
  for (const r of load(f)) {
    if (r['部門'] !== '会員費') continue;
    const at = isoOf(r['売上日時']);
    otherSales.push({
      id: `labora-${location}-${otherSales.length}`,
      date: new Date(new Date(at).getTime() + 9 * 3600e3).toISOString().slice(0, 10),
      location,
      category: r['内容'] === '登録料' ? 'REGISTRATION_FEE' : 'RENEWAL_FEE',
      amount: Number(String(r['金額']).replace(/[^0-9]/g, '')) || 0,
      payMethod: /クレジット/.test(r['支払い方法']) ? 'オンライン決済' : r['支払い方法'],
      memo: `${r['品目']}／${r['顧客']}`,
    });
  }
}
const first = `${MONTH}-01`;
const files: Record<string, any> = { '月次サマリー': buildMonthlySummary(checkins, first, otherSales).rows };
for (const [loc, name] of [['YABASE', 'やばせ'], ['ASP', 'ASP']] as const) {
  files[`${name}_一般明細`] = buildGeneralDetail(checkins, loc, first, otherSales).rows;
  files[`${name}_定期明細`] = buildRecurringDetail(checkins, loc, first).rows;
  files[`${name}_入金予定明細`] = buildPaymentDetail(checkins, otherSales, loc, first).rows;
}
files['決済済み未利用'] = buildPrepaidList(checkins, first).rows;
fs.writeFileSync(`${DIR}/app.json`, JSON.stringify({ month: MONTH, files }, null, 1));
for (const r of files['月次サマリー'].slice(0, 12)) console.log(r.slice(0, 5).join(' | '));
// kintone 取込用 CSV
const kintone = buildKintoneCsv(checkins, otherSales, first);
fs.writeFileSync(`${DIR}/${kintone.filename}`, encodeShiftJis(kintone.rows.map((r) => r.join(',')).join('\r\n') + '\r\n'));
for (const o of kintone.orders) console.log(o.location, o.code, o.name, o.amount);
console.log('確認が要る点:', kintone.warnings);
