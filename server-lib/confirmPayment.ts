// 決済が済んだ施設予約を確定する（暗証番号の発行・PAID への更新・クーポン・LINE 通知）。
//
// 決済後の画面の戻り（stripe-callback）と Stripe からの通知（stripe-webhook）の両方がここを通る。
// 2 つはほぼ同時に届くので、予約 1 件ごとに「先に取りかかった方」だけが処理する（二重の鍵発行を防ぐ）。
// 複数日のまとめ予約は、metadata.checkinIds の全部の日を確定する。
import type Stripe from 'stripe';
import { getDb, COLLECTIONS, FieldValue, sql } from './db.js';
import { createBooking, isRemoteLockConfigured } from './remotelock.js';
import { notifyAdminRemoteLockFailure, notifyBookingComplete } from './notify.js';

const randomPin = (): string => Math.floor(1000 + Math.random() * 9000).toString();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const checkinIdsOf = (session: Stripe.Checkout.Session): string[] => {
  const raw = session.metadata?.checkinIds || session.metadata?.checkinId || '';
  return [...new Set(raw.split(',').map((v) => v.trim()).filter(Boolean))];
};

/** 決済待ちの予約に取りかかる印を付ける。ほかで処理中・確定済み・取り消し済みなら false（途中で止まった印は 2 分で無効） */
async function claim(id: string): Promise<boolean> {
  const { rows } = await sql<{ id: string }>(
    `update checkins
        set extra = coalesce(extra, '{}'::jsonb) || jsonb_build_object('confirmingAt', (extract(epoch from now()) * 1000)::bigint)
      where id = $1 and status = 'PENDING'
        and coalesce((extra->>'confirmingAt')::bigint, 0) < (extract(epoch from now()) * 1000)::bigint - 120000
      returning id`,
    [id]
  );
  return rows.length > 0;
}

async function confirmOne(id: string, sessionId: string, preferredPin: string | null, source: string): Promise<string> {
  const ref = getDb().collection(COLLECTIONS.CHECKINS).doc(id);
  const c = (await ref.get()).data()!;
  let pinCode = preferredPin || randomPin();
  let remoteLockError: string | null = null;
  if (!c.skipRemoteLock && isRemoteLockConfigured()) {
    try {
      const start = parseInt(String(c.startTime).split(':')[0], 10);
      const day = String(c.date).slice(0, 10);
      const at = (h: number) => `${day}T${String(h).padStart(2, '0')}:00:00+09:00`;
      const result = await createBooking({
        checkinId: id,
        name: `Checkin ${id}`,
        startsAt: at(start),
        endsAt: at(start + Number(c.duration)),
        location: c.location,
        facilityType: c.facilityType,
        pin: preferredPin || undefined,
      });
      pinCode = result.pinCode;
    } catch (error) {
      console.error(`RemoteLock API error (${source}):`, error);
      remoteLockError = error instanceof Error ? error.message : String(error);
    }
  }
  await ref.update({
    status: 'PAID',
    pinCode,
    paymentId: sessionId,
    updatedAt: new Date().toISOString(),
    ...(remoteLockError ? { remoteLockFailed: true, remoteLockError } : {}),
  });
  if (remoteLockError) {
    await notifyAdminRemoteLockFailure({
      checkinId: id,
      location: c.location,
      facilityType: c.facilityType,
      date: c.date,
      startTime: c.startTime,
      duration: c.duration,
      pinCode,
      error: remoteLockError,
      source,
    });
  }
  return pinCode;
}

async function countCoupon(primaryId: string): Promise<void> {
  const db = getDb();
  const c = (await db.collection(COLLECTIONS.CHECKINS).doc(primaryId).get()).data();
  if (!c?.couponId) return;
  try {
    await db.collection('coupons').doc(c.couponId).update({ usedCount: FieldValue.increment(1) });
    await db.collection('couponRedemptions').add({
      couponId: c.couponId,
      userId: c.userId,
      checkinId: primaryId,
      discount: c.couponDiscount || 0,
      createdAt: new Date().toISOString(),
    });
  } catch (e) {
    console.error('Coupon usage update error:', e);
  }
}

/**
 * 支払い済みのセッションの予約を全部確定する。何度呼んでもよい。
 * もう一方が処理中の分は waitMs まで待つ。決済待ちが残っていなければ true。
 */
export async function confirmPaidSession(
  session: Stripe.Checkout.Session,
  source: string,
  waitMs: number
): Promise<boolean> {
  const ids = checkinIdsOf(session);
  if (ids.length === 0) return true;
  const primaryId = session.metadata?.checkinId || ids[0];
  let groupPin: string | null = null;
  for (const id of ids) {
    if (!(await claim(id))) continue;
    const pin = await confirmOne(id, session.id, groupPin, source);
    if (ids.length > 1 && !groupPin) groupPin = pin;
    if (id === primaryId) await countCoupon(primaryId);
  }

  const until = Date.now() + waitMs;
  for (;;) {
    const { rows } = await sql<{ id: string }>(
      `select id from checkins where id = any($1::text[]) and status = 'PENDING'`,
      [ids]
    );
    if (rows.length === 0) break;
    if (Date.now() >= until) return false;
    await sleep(700);
  }
  await notifyBookingComplete(primaryId);
  return true;
}
