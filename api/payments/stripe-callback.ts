import type { VercelRequest, VercelResponse } from '@vercel/node';
import Stripe from 'stripe';
import { getDb, COLLECTIONS } from '../../server-lib/db.js';
import { checkinIdsOf, confirmPaidSession } from '../../server-lib/confirmPayment.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'https://your-app.vercel.app';

  try {
    const { session_id, checkin_id } = req.query;

    // ---- イベント参加費・月額会員の決済から戻ってきたとき ----
    const kind = req.query.kind as string | undefined;
    if ((kind === 'event' || kind === 'membership') && session_id) {
      const billing = await import('../../server-lib/billing.js');
      const stripe = billing.getStripe();
      if (!stripe) return res.redirect(`${baseUrl}/?error=stripe_not_configured`);
      const session = await stripe.checkout.sessions.retrieve(session_id as string);
      if (kind === 'event') {
        const parentId = (session.metadata?.eventId || req.query.parent_id || '') as string;
        const page = `${baseUrl}/events/${parentId}`;
        if (session.payment_status !== 'paid') return res.redirect(`${page}?payment=cancelled`);
        await billing.completeRegistration(session);
        return res.redirect(`${page}?payment=done`);
      }
      // 月額会員: 初回の請求が支払い済みなら、通知（Webhook）を待たずに会員を有効にする
      if (session.payment_status === 'paid' && session.invoice) {
        const invoiceId = typeof session.invoice === 'string' ? session.invoice : session.invoice.id;
        if (invoiceId) await billing.handleInvoicePaid(stripe, await stripe.invoices.retrieve(invoiceId));
        return res.redirect(`${baseUrl}/reservations?membership=started`);
      }
      return res.redirect(`${baseUrl}/reservations?membership=cancelled`);
    }

    if (!session_id || !checkin_id) {
      return res.redirect(`${baseUrl}/?error=missing_params`);
    }

    const sessionId = session_id as string;
    const checkinId = checkin_id as string;

    const db = getDb();
    const checkinDoc = await db.collection(COLLECTIONS.CHECKINS).doc(checkinId).get();

    if (!checkinDoc.exists) {
      return res.redirect(`${baseUrl}/?error=checkin_not_found`);
    }

    const checkin = checkinDoc.data()!;

    // Stripe Session検証
    const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
    if (!stripeSecretKey) {
      return res.redirect(`${baseUrl}/?error=stripe_not_configured`);
    }

    const stripe = new Stripe(stripeSecretKey);
    const session = await stripe.checkout.sessions.retrieve(sessionId);

    if (session.payment_status !== 'paid') {
      return res.redirect(`${baseUrl}/payment?cancelled=true`);
    }

    // 支払いと予約の組み合わせが違うときは確定しない
    if (!checkinIdsOf(session).includes(checkinId)) {
      return res.redirect(`${baseUrl}/?error=payment_error`);
    }
    // 予約を確定する（Stripe からの通知と同時に来ても、処理は 1 回だけ）
    await confirmPaidSession(session, 'stripe-callback', 20000);

    const groupParam = checkin.groupId ? `&groupId=${checkin.groupId}` : '';
    return res.redirect(`${baseUrl}/complete?checkinId=${checkinId}${groupParam}`);
  } catch (error) {
    console.error('Stripe callback error:', error);
    return res.redirect(`${baseUrl}/?error=payment_error`);
  }
}
