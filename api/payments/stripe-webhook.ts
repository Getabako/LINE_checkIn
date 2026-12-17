import type { VercelRequest, VercelResponse } from '@vercel/node';
import Stripe from 'stripe';
import { getDb, COLLECTIONS, FieldValue, sql } from '../../server-lib/db.js';
import { createBooking, isRemoteLockConfigured } from '../../server-lib/remotelock.js';

function generatePinCode(): string {
  return Math.floor(1000 + Math.random() * 9000).toString();
}

// Vercelでraw bodyを受け取るための設定
export const config = {
  api: {
    bodyParser: false,
  },
};

async function getRawBody(req: VercelRequest): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!stripeSecretKey || !webhookSecret) {
    return res.status(500).json({ error: 'Stripe not configured' });
  }

  const stripe = new Stripe(stripeSecretKey);

  try {
    const rawBody = await getRawBody(req);
    const signature = req.headers['stripe-signature'] as string;

    const event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);

    // ---- 施設予約以外の決済（イベント参加費・月額会員の登録料／更新料） ----
    {
      const billing = await import('../../server-lib/billing.js');
      const obj = event.data.object as any;
      const kind = obj?.metadata?.kind as string | undefined;
      if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
        if (billing.isRegKind(kind)) {
          await billing.completeRegistration(obj as Stripe.Checkout.Session);
          return res.status(200).json({ received: true });
        }
        // 月額会員の申込みは、続けて届く invoice.paid で会員の有効化と売上計上を行う
        if (kind === 'membership') return res.status(200).json({ received: true });
      }
      if (event.type === 'checkout.session.expired' || event.type === 'checkout.session.async_payment_failed') {
        if (billing.isRegKind(kind) && obj.metadata?.registrationId) {
          await billing.releaseHold(obj.metadata.registrationId);
        }
        // 施設予約: 決済が終わらないまま決済画面の期限（30 分）が過ぎた予約を消して、押さえていた枠を空ける。
        // 決済が済んだ予約（PAID）には触らない
        if (event.type === 'checkout.session.expired' && !kind) {
          const ids = String(obj.metadata?.checkinIds || obj.metadata?.checkinId || '')
            .split(',')
            .map((v: string) => v.trim())
            .filter(Boolean);
          if (ids.length > 0) {
            const { rows } = await sql<{ id: string }>(
              `delete from checkins where id = any($1::text[]) and status = 'PENDING' returning id`,
              [ids]
            );
            console.log(`Webhook: released ${rows.length} pending checkin(s) for expired session ${obj.id}`);
          }
        }
        return res.status(200).json({ received: true });
      }
      if (event.type === 'invoice.paid') {
        await billing.handleInvoicePaid(stripe, obj as Stripe.Invoice);
        return res.status(200).json({ received: true });
      }
      if (event.type === 'invoice.payment_failed') {
        await billing.handleInvoicePaymentFailed(stripe, obj as Stripe.Invoice);
        return res.status(200).json({ received: true });
      }
      if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
        await billing.handleSubscriptionChanged(
          obj as Stripe.Subscription,
          event.type === 'customer.subscription.deleted'
        );
        return res.status(200).json({ received: true });
      }
    }

    // ---- Stripe の管理画面で返金されたとき（施設予約） ----
    // 先方は返金を Stripe の画面で行う。アプリの「全額返金」ボタンやキャンセル時の自動返金と同じ記録を残し、
    // 経理用CSV の「全額返金」の行・入金予定明細のマイナスの行に出す。アプリから返金した分（metadata.checkinId あり）は記録済みなので触らない
    if (event.type === 'charge.refunded') {
      await recordDashboardRefund(stripe, event.data.object as Stripe.Charge);
      return res.status(200).json({ received: true });
    }

    if (event.type === 'checkout.session.completed') {
      const session = event.data.object as Stripe.Checkout.Session;
      const checkinId = session.metadata?.checkinId;

      if (!checkinId) {
        console.error('Webhook: Missing checkinId in metadata');
        return res.status(200).json({ received: true });
      }

      const db = getDb();
      const checkinDoc = await db.collection(COLLECTIONS.CHECKINS).doc(checkinId).get();

      if (!checkinDoc.exists) {
        console.error(`Webhook: Checkin ${checkinId} not found`);
        return res.status(200).json({ received: true });
      }

      const checkin = checkinDoc.data()!;

      // 既にPAID済みならスキップ
      if (checkin.status === 'PAID') {
        return res.status(200).json({ received: true, already_processed: true });
      }

      // PIN発行
      let pinCode: string;
      let remoteLockError: string | null = null;

      if (isRemoteLockConfigured()) {
        try {
          const startHour = parseInt(checkin.startTime.split(':')[0], 10);
          const endHour = startHour + checkin.duration;
          const parsedDate = new Date(checkin.date);
          const dateStr = parsedDate.toISOString().split('T')[0];

          const startsAt = `${dateStr}T${String(startHour).padStart(2, '0')}:00:00+09:00`;
          const endsAt = `${dateStr}T${String(endHour).padStart(2, '0')}:00:00+09:00`;

          const result = await createBooking({
            checkinId,
            name: `Checkin ${checkinId}`,
            startsAt,
            endsAt,
            location: checkin.location,
            facilityType: checkin.facilityType,
          });
          pinCode = result.pinCode;
        } catch (error) {
          console.error('RemoteLock API error in webhook:', error);
          pinCode = generatePinCode();
          remoteLockError = error instanceof Error ? error.message : String(error);
        }
      } else {
        pinCode = generatePinCode();
      }

      await checkinDoc.ref.update({
        status: 'PAID',
        pinCode,
        paymentId: session.id,
        updatedAt: new Date().toISOString(),
        ...(remoteLockError ? { remoteLockFailed: true, remoteLockError } : {}),
      });
      if (remoteLockError) {
        const { notifyAdminRemoteLockFailure } = await import('../../server-lib/notify.js');
        await notifyAdminRemoteLockFailure({
          checkinId,
          location: checkin.location,
          facilityType: checkin.facilityType,
          date: checkin.date,
          startTime: checkin.startTime,
          duration: checkin.duration,
          pinCode,
          error: remoteLockError,
          source: 'stripe-webhook',
        });
      }

      // クーポン使用回数を更新
      if (checkin.couponId) {
        try {
          const couponRef = db.collection('coupons').doc(checkin.couponId);
                    await couponRef.update({ usedCount: FieldValue.increment(1) });

          await db.collection('couponRedemptions').add({
            couponId: checkin.couponId,
            userId: checkin.userId,
            checkinId,
            discount: checkin.couponDiscount || 0,
            createdAt: new Date().toISOString(),
          });
        } catch (e) {
          console.error('Coupon usage update error:', e);
        }
      }

      // 予約完了をLINEで通知（冪等）
      try {
        const { notifyBookingComplete } = await import('../../server-lib/notify.js');
        await notifyBookingComplete(checkinId);
      } catch (e) {
        console.error('notify error (webhook):', e);
      }

      console.log(`Webhook: Checkin ${checkinId} processed successfully`);
    }

    return res.status(200).json({ received: true });
  } catch (error) {
    console.error('Webhook error:', error);
    if (error instanceof Stripe.errors.StripeSignatureVerificationError) {
      return res.status(400).json({ error: 'Invalid signature' });
    }
    return res.status(500).json({ error: 'Webhook handler failed' });
  }
}

/** Stripe の画面で行われた返金を、その決済の予約に記録する（全額返金のときだけ。一部返金は記録せずログに残す） */
async function recordDashboardRefund(stripe: Stripe, charge: Stripe.Charge): Promise<void> {
  const pi = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id;
  if (!pi) return;
  const sessions = await stripe.checkout.sessions.list({ payment_intent: pi, limit: 1 });
  const session = sessions.data[0];
  if (!session || session.metadata?.kind) return; // イベント参加費・月額会員は別の仕組み
  const refunds = await stripe.refunds.list({ payment_intent: pi, limit: 100 });
  const fromDashboard = refunds.data.filter((r) => !r.metadata?.checkinId && r.status !== 'failed' && r.status !== 'canceled');
  if (!fromDashboard.length) return;
  const refunded = fromDashboard.reduce((sum, r) => sum + r.amount, 0);
  const latest = fromDashboard.reduce((a, b) => (b.created > a.created ? b : a));

  const db = getDb();
  const snap = await db.collection(COLLECTIONS.CHECKINS).where('paymentId', '==', session.id).get();
  const targets = snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Record<string, any>) }) as Record<string, any> & { id: string })
    .filter((c) => !c.refundByAdmin && (c.status === 'PAID' || (c.status === 'CANCELLED' && Number(c.cancelFee) > 0)));
  if (!targets.length) return;
  const amountOf = (c: Record<string, any>) => (c.status === 'CANCELLED' ? Number(c.cancelFee) || 0 : Number(c.totalPrice) || 0);
  const due = targets.reduce((sum, c) => sum + amountOf(c), 0);
  if (refunded < due) {
    console.error(`Webhook: partial refund on ${session.id} (${refunded}/${due}) was not recorded. Record it by hand.`);
    return;
  }
  const refundedAt = new Date(latest.created * 1000).toISOString();
  const now = new Date().toISOString();
  const { releaseLockFor } = await import('../../server-lib/lockQueue.js');
  for (const c of targets) {
    if (c.status === 'PAID') {
      await releaseLockFor({ ...c, status: 'CANCELLED' } as Parameters<typeof releaseLockFor>[0]).catch((e) =>
        console.error('RemoteLock release error (dashboard refund):', e)
      );
    }
    await db.collection(COLLECTIONS.CHECKINS).doc(c.id).update({
      status: 'CANCELLED',
      cancelFee: 0,
      cancelledAt: c.cancelledAt || refundedAt,
      refundByAdmin: true,
      refundAmount: amountOf(c),
      refundedAt,
      refundId: latest.id,
      refundedBy: 'stripe-dashboard',
      updatedAt: now,
    });
  }
  console.log(`Webhook: recorded dashboard refund ${latest.id} for ${targets.length} checkin(s)`);
}
