import type { VercelRequest, VercelResponse } from '@vercel/node';
import Stripe from 'stripe';
import crypto from 'crypto';
import { facilityMeta } from '../../server-lib/paymentMeta.js';
import { getDb, COLLECTIONS, FieldValue } from '../../server-lib/db.js';
import { verifyLiffToken } from '../../server-lib/auth.js';
import { createBooking, isRemoteLockConfigured } from '../../server-lib/remotelock.js';
import { createLogger } from '../../server-lib/logger.js';
import * as holidayJpModule from '@holiday-jp/holiday_jp';
// CommonJSパッケージのため、Vercel ESMランタイムでは default 経由で参照する
const holidayJp: any = (holidayJpModule as any).default ?? holidayJpModule;
const isJpHoliday = (date: Date): boolean => holidayJp.isHoliday(date);

const log = createLogger('api.payments.create-checkout');

import { loadPriceTable, type PriceTable } from '../../server-lib/prices.js';

const VALID_LOCATIONS = ['ASP', 'YABASE'];
const VALID_FACILITY_TYPES = ['GYM', 'TRAINING_PRIVATE', 'TRAINING_SHARED'];

const FACILITY_NAMES: Record<string, string> = {
  GYM: '体育館',
  TRAINING_PRIVATE: 'トレーニングルーム（貸切）',
  TRAINING_SHARED: 'トレーニングルーム（相席）',
};

const LOCATION_NAMES: Record<string, string> = {
  ASP: 'みんなの体育館 ASP',
  YABASE: 'みんなの体育館 やばせ',
};

function isWeekend(date: Date): boolean {
  const day = date.getDay();
  if (day === 0 || day === 6) return true;
  return isJpHoliday(date);
}

function getTimeSlot(hour: number): 'DAYTIME' | 'EVENING' {
  return hour < 17 ? 'DAYTIME' : 'EVENING';
}

function calculatePrice(
  priceTable: PriceTable,
  location: string,
  facilityType: string,
  date: Date,
  startTime: string,
  duration: number
): number {
  const dayType = isWeekend(date) ? 'WEEKEND' : 'WEEKDAY';
  const startHour = parseInt(startTime.split(':')[0], 10);

  const facilityPrices = priceTable[location]?.[facilityType];
  if (!facilityPrices) {
    throw new Error(`No price table for ${location}/${facilityType}`);
  }

  let totalPrice = 0;
  for (let i = 0; i < duration; i++) {
    const currentHour = startHour + i;
    const dayPrices = facilityPrices[dayType];
    if ('ALLDAY' in dayPrices) {
      totalPrice += dayPrices.ALLDAY;
    } else {
      const timeSlot = getTimeSlot(currentHour);
      totalPrice += dayPrices[timeSlot];
    }
  }
  return totalPrice;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  log.debug('request.in', { method: req.method });
  try {
    const profile = await verifyLiffToken(req.headers.authorization);
    if (!profile) {
      log.warn('unauthorized');
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const db = getDb();
    const usersRef = db.collection(COLLECTIONS.USERS);

    // ユーザーを取得または作成
    let userId: string;
    const userSnapshot = await usersRef.where('lineUserId', '==', profile.userId).limit(1).get();

    if (userSnapshot.empty) {
      const now = new Date().toISOString();
      const docRef = await usersRef.add({
        lineUserId: profile.userId,
        displayName: profile.displayName,
        pictureUrl: profile.pictureUrl || null,
        createdAt: now,
        updatedAt: now,
      });
      userId = docRef.id;
    } else {
      userId = userSnapshot.docs[0].id;
    }

    const { location, facilityType, date, dates, startTime, duration, couponCode, recurring } = req.body;

    // 定期予約の場合、日付を自動計算
    let resolvedDates: string[] | null = null;
    if (recurring && date) {
      const { type: recurringType, count: recurringCount } = recurring as { type: 'WEEKLY' | 'BIWEEKLY'; count: number };
      const baseDate = new Date(date);
      const interval = recurringType === 'BIWEEKLY' ? 14 : 7;
      resolvedDates = [];
      for (let i = 0; i < recurringCount; i++) {
        const d = new Date(baseDate);
        d.setDate(d.getDate() + interval * i);
        resolvedDates.push(d.toISOString().split('T')[0]);
      }
    } else if (dates && Array.isArray(dates) && dates.length > 0) {
      resolvedDates = dates as string[];
    }

    // バリデーション
    if (!location || !facilityType || (!date && !resolvedDates) || !startTime || !duration) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    if (!VALID_LOCATIONS.includes(location)) {
      return res.status(400).json({ error: 'Invalid location' });
    }

    if (!VALID_FACILITY_TYPES.includes(facilityType)) {
      return res.status(400).json({ error: 'Invalid facility type' });
    }

    // 料金マスタ（管理画面の上書き反映）を読み込み
    const PRICE_TABLE = await loadPriceTable();

    if (!PRICE_TABLE[location]?.[facilityType]) {
      return res.status(400).json({ error: `Facility type ${facilityType} is not available at ${location}` });
    }

    // 複数日 or 単一日の処理
    const allDates = resolvedDates || [date];
    const isMultiDate = allDates.length > 1;
    const groupId = isMultiDate ? crypto.randomUUID() : null;

    // 重複チェック（体育館・貸切トレは同時間帯1組のみ、相席トレは定員内OK）
    // 複合インデックス回避のため date のみでクエリし、他条件はメモリ側でフィルタ
    const SHARED_CAPACITY = 10;
    const newStart = parseInt(startTime.split(':')[0], 10);
    const newEnd = newStart + duration;

    for (const d of allDates) {
      const existingSnapshot = await db.collection(COLLECTIONS.CHECKINS)
        .where('date', '==', d)
        .get();

      const overlapping = existingSnapshot.docs.filter((doc) => {
        const ex = doc.data();
        if (ex.location !== location) return false;
        if (ex.facilityType !== facilityType) return false;
        if (ex.status !== 'PENDING' && ex.status !== 'PAID') return false;
        const exStart = parseInt(ex.startTime.split(':')[0], 10);
        const exEnd = exStart + (ex.duration || 0);
        return newStart < exEnd && exStart < newEnd;
      });

      if (facilityType === 'TRAINING_SHARED') {
        if (overlapping.length >= SHARED_CAPACITY) {
          return res.status(409).json({ error: `${d} ${startTime}〜は定員に達しています` });
        }
      } else {
        if (overlapping.length > 0) {
          return res.status(409).json({ error: `${d} ${startTime}〜は既に予約されています` });
        }
      }
    }

    // 各日の料金を計算
    let grandTotalPrice = 0;
    const perDatePrices: { date: string; price: number }[] = [];
    for (const d of allDates) {
      const parsedDate = new Date(d);
      const price = calculatePrice(PRICE_TABLE, location, facilityType, parsedDate, startTime, duration);
      perDatePrices.push({ date: d, price });
      grandTotalPrice += price;
    }

    // 会員割引の適用（discountType に応じて1日料金から差し引く額を算出）
    // perDatePrices[i].price がその日の通常料金（時間ぶん合計）
    let memberTypeName: string | null = null;
    const memberDiscountPerDate: number[] = perDatePrices.map(() => 0);
    try {
      const membershipSnapshot = await db
        .collection('userMemberships')
        .where('lineUserId', '==', profile.userId)
        .where('isActive', '==', true)
        .limit(1)
        .get();

      if (!membershipSnapshot.empty) {
        const membership = membershipSnapshot.docs[0].data();
        const memberTypeDoc = await db.collection('memberTypes').doc(membership.memberTypeId).get();
        if (memberTypeDoc.exists) {
          const memberType = memberTypeDoc.data()!;
          memberTypeName = memberType.name || null;

          // 施設別の割引設定を解決（体育館=GYM / ジム=TRAINING_*）
          const isGym = facilityType === 'GYM';
          let discountType: string;
          let discountValue: number;
          if (!isGym && memberType.monthlyCoversTraining) {
            discountType = 'FREE';
            discountValue = 0;
          } else {
            const t = isGym ? memberType.gymDiscountType : memberType.trainingDiscountType;
            const v = isGym ? memberType.gymDiscountValue : memberType.trainingDiscountValue;
            if (t) {
              discountType = t;
              discountValue = Number(v) || 0;
            } else {
              // 後方互換
              discountType = memberType.discountType || (memberType.discounts ? 'FIXED_PER_HOUR' : 'NONE');
              discountValue = Number(memberType.discountValue) || 0;
            }
          }

          for (let i = 0; i < perDatePrices.length; i++) {
            const dayBase = perDatePrices[i].price;
            let dayDiscount = 0;
            if (discountType === 'FREE') {
              dayDiscount = dayBase;
            } else if (discountType === 'PERCENTAGE') {
              dayDiscount = Math.floor(dayBase * (discountValue / 100));
            } else if (discountType === 'FIXED_PER_HOUR') {
              dayDiscount = Math.min(dayBase, Math.abs(discountValue) * duration);
            } else if (memberType.discounts) {
              // 旧データ互換: 拠点別の固定/h
              const legacyPerHour = Number(memberType.discounts?.[location]) || 0;
              if (legacyPerHour !== 0) {
                dayDiscount = Math.min(dayBase, Math.abs(legacyPerHour) * duration);
              }
            }
            memberDiscountPerDate[i] = dayDiscount;
          }
        }
      }
    } catch (e) {
      console.error('Member discount check error:', e);
    }

    const totalMemberDiscount = memberDiscountPerDate.reduce((s, v) => s + v, 0);

    // クーポン割引の適用（合計金額に対して1回）
    let couponDiscount = 0;
    let couponId: string | null = null;
    if (couponCode) {
      try {
        const couponSnapshot = await db
          .collection('coupons')
          .where('code', '==', couponCode.toUpperCase().trim())
          .where('isActive', '==', true)
          .limit(1)
          .get();

        if (!couponSnapshot.empty) {
          const coupon = couponSnapshot.docs[0].data();
          couponId = couponSnapshot.docs[0].id;
          const priceAfterMember = grandTotalPrice - totalMemberDiscount;

          if (coupon.discountType === 'PERCENTAGE') {
            couponDiscount = Math.floor(priceAfterMember * (coupon.discountValue / 100));
          } else if (coupon.discountType === 'FIXED') {
            couponDiscount = Math.min(coupon.discountValue, priceAfterMember);
          }
        }
      } catch (e) {
        console.error('Coupon validation error:', e);
      }
    }

    const finalPrice = Math.max(0, grandTotalPrice - totalMemberDiscount - couponDiscount);

    // スキップフラグ（環境変数のみで制御。クライアントからの指定は受け付けない）
    const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
    // 支払いが 0 円（月額会員でトレーニングルームが月額に含まれる等）のときも、決済画面を通さずその場で確定する
    const skipPayment = !stripeSecretKey || process.env.SKIP_PAYMENT === 'true' || finalPrice === 0;
    const skipRemoteLock = process.env.SKIP_REMOTELOCK === 'true';

    // Firestore: 各日付のCheckin作成 (status: PENDING)
    const now = new Date().toISOString();
    const checkinIds: string[] = [];

    // クーポン割引を日数で按分
    const couponDiscountPerDay = allDates.length > 0 ? Math.floor(couponDiscount / allDates.length) : 0;
    const couponDiscountRemainder = couponDiscount - couponDiscountPerDay * allDates.length;

    for (let i = 0; i < allDates.length; i++) {
      const d = allDates[i];
      const dayPrice = perDatePrices[i].price;
      const dayCouponDiscount = couponDiscountPerDay + (i === 0 ? couponDiscountRemainder : 0);
      const dayMemberDiscount = memberDiscountPerDate[i] || 0;
      const dayFinalPrice = Math.max(0, dayPrice - dayMemberDiscount - dayCouponDiscount);

      const checkinData = {
        userId,
        location,
        facilityType,
        date: d,
        startTime,
        duration,
        totalPrice: dayFinalPrice,
        originalPrice: dayPrice,
        memberDiscount: dayMemberDiscount,
        memberTypeName,
        couponCode: couponCode || null,
        couponId,
        couponDiscount: dayCouponDiscount,
        pinCode: null,
        status: 'PENDING',
        paymentId: null,
        skipRemoteLock,
        groupId,
        recurringType: recurring?.type || null,
        createdAt: now,
        updatedAt: now,
      };

      const checkinRef = await db.collection(COLLECTIONS.CHECKINS).add(checkinData);
      checkinIds.push(checkinRef.id);
    }

    const primaryCheckinId = checkinIds[0];

    if (skipPayment) {
      // 各日付のcheckinにPINを発行（グループ内は同一PINを使用）
      let groupPinCode: string | null = null;

      for (let i = 0; i < checkinIds.length; i++) {
        const cId = checkinIds[i];
        const d = allDates[i];
        let pinCode: string;
        let remoteLockError: string | null = null;

        if (!skipRemoteLock && isRemoteLockConfigured()) {
          try {
            const startHour = parseInt(startTime.split(':')[0], 10);
            const endHour = startHour + duration;
            const parsedDate = new Date(d);
            const dateStr = parsedDate.toISOString().split('T')[0];
            const startsAt = `${dateStr}T${String(startHour).padStart(2, '0')}:00:00+09:00`;
            const endsAt = `${dateStr}T${String(endHour).padStart(2, '0')}:00:00+09:00`;

            const result = await createBooking({
              checkinId: cId,
              name: `Checkin ${cId}`,
              startsAt,
              endsAt,
              location,
              facilityType,
              pin: groupPinCode || undefined,
            });
            pinCode = result.pinCode;
          } catch (error) {
            console.error('RemoteLock API error, falling back to random PIN:', error);
            pinCode = groupPinCode || Math.floor(1000 + Math.random() * 9000).toString();
            remoteLockError = error instanceof Error ? error.message : String(error);
          }
        } else {
          pinCode = groupPinCode || Math.floor(1000 + Math.random() * 9000).toString();
        }

        // グループ内は最初のPINを共有
        if (!groupPinCode && isMultiDate) {
          groupPinCode = pinCode;
        }

        await db.collection(COLLECTIONS.CHECKINS).doc(cId).update({
          status: 'PAID',
          pinCode,
          updatedAt: new Date().toISOString(),
          ...(remoteLockError ? { remoteLockFailed: true, remoteLockError } : {}),
        });
        if (remoteLockError) {
          const { notifyAdminRemoteLockFailure } = await import('../../server-lib/notify.js');
          await notifyAdminRemoteLockFailure({
            checkinId: cId,
            location,
            facilityType,
            date: d,
            startTime,
            duration,
            pinCode,
            error: remoteLockError,
            source: 'skip-payment',
          });
        }
      }

      // クーポン使用回数を更新（SKIP_PAYMENT時）
      if (couponId) {
        try {
                    await db.collection('coupons').doc(couponId).update({ usedCount: FieldValue.increment(1) });
          await db.collection('couponRedemptions').add({
            couponId,
            userId,
            checkinId: primaryCheckinId,
            discount: couponDiscount,
            createdAt: new Date().toISOString(),
          });
        } catch (e) {
          console.error('Coupon usage update error:', e);
        }
      }

      // 予約完了をLINEで通知（代表のcheckinに対して1回／冪等）
      try {
        const { notifyBookingComplete } = await import('../../server-lib/notify.js');
        await notifyBookingComplete(primaryCheckinId);
      } catch (e) {
        console.error('notify error (skip):', e);
      }

      log.op('checkout.skip.paid', {
        lineUserId: profile.userId,
        primaryCheckinId,
        checkinIds,
        groupId,
        location,
        facilityType,
        finalPrice,
        dayCount: allDates.length,
      });
      return res.status(200).json({
        checkinId: primaryCheckinId,
        checkinIds,
        groupId,
        mode: 'skip',
      });
    }

    const stripe = new Stripe(stripeSecretKey);
    const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'https://your-app.vercel.app';

    const locationName = LOCATION_NAMES[location] || location;
    const facilityName = FACILITY_NAMES[facilityType] || facilityType;

    const productName = isMultiDate
      ? `${locationName} ${facilityName} ${duration}時間利用 × ${allDates.length}日`
      : `${locationName} ${facilityName} ${duration}時間利用`;
    const parsedFirstDate = new Date(allDates[0]);
    const productDesc = isMultiDate
      ? `${parsedFirstDate.toLocaleDateString('ja-JP')} 他${allDates.length - 1}日 ${startTime}〜`
      : `${parsedFirstDate.toLocaleDateString('ja-JP')} ${startTime}〜`;

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      // payment_method_types を省略すると Stripe Dashboard で有効化された決済方法
      // （カード・PayPay 等）が自動表示される（automatic_payment_methods は Checkout では無効なパラメータ）
      line_items: [
        {
          price_data: {
            currency: 'jpy',
            product_data: {
              name: productName,
              description: productDesc,
            },
            unit_amount: finalPrice,
          },
          quantity: 1,
        },
      ],
      // 決済画面の期限（Stripe の最短 30 分）。期限が過ぎると Stripe から通知が来て、押さえていた枠を空ける（stripe-webhook）
      expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
      success_url: `${baseUrl}/api/payments/stripe-callback?session_id={CHECKOUT_SESSION_ID}&checkin_id=${primaryCheckinId}`,
      cancel_url: `${baseUrl}/payment?cancelled=true`,
      metadata: {
        checkinId: primaryCheckinId,
        checkinIds: checkinIds.join(','),
        groupId: groupId || '',
      },
      // Stripe の「支払い」一覧と入金の明細レポートにも予約番号を出す（経理の突き合わせ用）。
      // セッションの metadata は支払い（PaymentIntent）には引き継がれないため、ここでも渡す
      payment_intent_data: {
        description: `${productName} ${productDesc}`.slice(0, 500),
        metadata: {
          kind: 'checkin',
          checkinId: primaryCheckinId,
          checkinIds: checkinIds.join(',').slice(0, 500),
          groupId: groupId || '',
          ...facilityMeta('施設予約', location, facilityType),
          useDate: allDates[0] || '',
        },
      },
    });

    // 全checkinにpaymentIdを設定
    for (const cId of checkinIds) {
      await db.collection(COLLECTIONS.CHECKINS).doc(cId).update({
        paymentId: session.id,
        updatedAt: new Date().toISOString(),
      });
    }

    log.op('checkout.stripe.session.created', {
      lineUserId: profile.userId,
      sessionId: session.id,
      primaryCheckinId,
      checkinIds,
      groupId,
      location,
      facilityType,
      finalPrice,
      dayCount: allDates.length,
    });
    return res.status(200).json({
      checkoutUrl: session.url,
      checkinId: primaryCheckinId,
      checkinIds,
      groupId,
      mode: 'stripe',
    });
  } catch (error) {
    log.error('handler.fail', { message: String(error) });
    const msg = error instanceof Error ? error.message : String(error);
    return res.status(500).json({ error: `Server error: ${msg}` });
  }
}
