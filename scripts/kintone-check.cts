// kintone 用 CSV の確認（DB には触らない）。
//   npx tsx scripts/kintone-check.cts <kintone取込ひな形.csv>
// ひな形と同じ受注になる予約を作り、受注メモ以外がバイト単位で一致するかを見る。
import fs from 'node:fs';
import { buildKintoneCsv, encodeShiftJis } from '../src/features/admin/kintoneCsv';

const mk = (location: string, date: string, startTime: string, duration: number, o: any = {}) => {
  const night = Number(startTime.slice(0, 2)) >= 17;
  const off = [0, 6].includes(new Date(date).getUTCDay()) || date === '2027-01-11';
  const unit = location === 'ASP' ? (night || off ? 2750 : 2200) : night || off ? 2200 : 1650;
  const { cut = 0, ...rest } = o;
  return { id: `${date}${startTime}${location}`, location, facilityType: 'GYM', date, startTime, duration, status: 'PAID', totalPrice: Math.round(unit * duration * (1 - cut)), ...rest };
};
const rec = { memberTypeName: 'S-01（定期）', isInvoicePayment: true, billingName: 'NPO法人秋田スポーツPLUS' };
const checkins: any[] = [
  mk('YABASE', '2027-01-13', '08:00', 8), mk('YABASE', '2027-01-14', '08:00', 6), mk('YABASE', '2027-01-16', '08:00', 6),
  mk('YABASE', '2027-01-17', '08:00', 13), mk('YABASE', '2027-01-11', '08:00', 9),
  { ...mk('YABASE', '2027-01-23', '08:00', 8), ...rec, totalPrice: 1925 * 8 },
  mk('ASP', '2027-01-13', '08:00', 7), mk('ASP', '2027-01-13', '17:00', 4), mk('ASP', '2027-01-14', '17:00', 3),
  mk('ASP', '2027-01-16', '08:00', 11), mk('ASP', '2027-01-17', '08:00', 12), mk('ASP', '2027-01-24', '08:00', 4),
  mk('ASP', '2027-01-24', '13:00', 1, { memberTypeName: '社員', cut: 0.5 }), mk('ASP', '2027-01-11', '08:00', 6),
  { ...mk('ASP', '2027-01-20', '10:00', 1), facilityType: 'TRAINING_SHARED', memberTypeName: '社員', totalPrice: 0 },
];
const out = buildKintoneCsv(checkins, [], '2027-01-01');
const sample = fs.readFileSync(process.argv[2]);
const decode = (b: Uint8Array) => new TextDecoder('shift_jis').decode(b);
const mine = decode(encodeShiftJis(out.rows.map((r) => r.join(',')).join('\r\n') + '\r\n'));
const blankMemo = (t: string) => t.split('\r\n').map((l, i) => { const c = l.split(','); if (i && c.length > 18) c[18] = ''; return c.join(','); });
// ひな形の定期団体（秋田スポーツPLUS）は、コードが【見本】で伏せてあるので読み替える
const a = blankMemo(mine), b = blankMemo(decode(sample)).map((l) => l.replaceAll('【見本】', '11378'));
console.log('文字コード', Buffer.from(encodeShiftJis(decode(sample))).equals(sample) ? 'OK' : 'NG', '／コード未定', out.pending);
console.log('warnings', out.warnings);
const diff = b.map((l, i) => (l === a[i] ? -1 : i)).filter((i) => i >= 0);
console.log(a.length === b.length && !diff.length ? 'OK ひな形と一致（受注メモ以外）' : `NG 行 ${diff} (${a.length}/${b.length})`);
for (const i of diff.slice(0, 2)) a[i]?.split(',').forEach((v, k) => v !== b[i].split(',')[k] && console.log(i, k + 1, v, b[i].split(',')[k]));
process.exitCode = a.length === b.length && !diff.length ? 0 : 1;
