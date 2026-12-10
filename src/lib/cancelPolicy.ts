// 施設予約のキャンセル料の決まり（DB には触らない）。2026-12-10 に先方から届いた決まり:
//   ・利用開始の 24 時間前まで … 無料（支払い済みの分は全額返金）
//   ・利用開始の 24 時間前を過ぎてから … キャンセル料 100%（返金なし）
// 基点は利用日ではなく「利用開始時刻」。開始が 1/1 13:00 なら、無料なのは 12/31 12:59 まで。
// 利用開始時刻を過ぎた予約はキャンセルできない。
// サーバー側（server-lib/cancelPolicy.ts）にも同じ計算があるので、変えるときは両方を直す。

/** 無料でキャンセルできるのは、利用開始の何時間前までか */
export const FREE_CANCEL_HOURS = 24;
/** 無料の期限を過ぎたあとのキャンセル料（利用料に対する割合・%） */
export const CANCEL_FEE_RATE = 100;

export interface CancelQuote {
  canCancel: boolean; // いまキャンセルできるか
  free: boolean; // 無料でキャンセルできる期間か
  fee: number; // キャンセル料（税込）
  refund: number; // 返金する額（税込。オンライン決済の分だけ実際に返金される）
  freeUntil: string | null; // 無料でキャンセルできる期限（ISO。この時刻より前なら無料）
}

type CancelTarget = { status?: string; date?: string; startTime?: string; totalPrice?: number };

/** 利用開始の日時（日本時間） */
export function usageStartAt(c: CancelTarget): Date | null {
  if (!c.date || !/^\d{4}-\d{2}-\d{2}$/.test(c.date)) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(c.startTime || '');
  const hh = String(m ? Number(m[1]) : 0).padStart(2, '0');
  const mm = m ? m[2] : '00';
  const d = new Date(`${c.date}T${hh}:${mm}:00+09:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function quoteCancel(c: CancelTarget, now: Date = new Date()): CancelQuote {
  const none: CancelQuote = { canCancel: false, free: false, fee: 0, refund: 0, freeUntil: null };
  if (c.status !== 'PAID' && c.status !== 'PENDING') return none;
  const start = usageStartAt(c);
  if (!start) return none;
  const freeUntil = new Date(start.getTime() - FREE_CANCEL_HOURS * 60 * 60 * 1000);
  if (now >= start) return { ...none, freeUntil: freeUntil.toISOString() };
  // 決済前（PENDING）の予約はお金をいただいていないので、キャンセル料もかからない
  const price = c.status === 'PAID' ? Math.max(0, Math.round(Number(c.totalPrice) || 0)) : 0;
  const free = now < freeUntil;
  const fee = free ? 0 : Math.floor((price * CANCEL_FEE_RATE) / 100);
  return { canCancel: true, free, fee, refund: price - fee, freeUntil: freeUntil.toISOString() };
}
