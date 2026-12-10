import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getDb, COLLECTIONS } from '../../server-lib/db.js';
import { verifyLiffToken } from '../../server-lib/auth.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const { id } = req.query;

    if (!id || typeof id !== 'string') {
      return res.status(400).json({ error: 'Invalid checkin ID' });
    }

    const profile = await verifyLiffToken(req.headers.authorization);
    if (!profile) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const db = getDb();

    // ユーザーを取得
    const usersSnapshot = await db.collection(COLLECTIONS.USERS)
      .where('lineUserId', '==', profile.userId)
      .limit(1)
      .get();

    if (usersSnapshot.empty) {
      return res.status(404).json({ error: 'User not found' });
    }
    const userId = usersSnapshot.docs[0].id;

    // チェックイン取得
    const checkinDoc = await db.collection(COLLECTIONS.CHECKINS).doc(id).get();

    if (!checkinDoc.exists) {
      return res.status(404).json({ error: 'Checkin not found' });
    }

    const checkinData = checkinDoc.data()!;

    // 自分のチェックインか確認
    if (checkinData.userId !== userId) {
      return res.status(404).json({ error: 'Checkin not found' });
    }

    // GET: チェックイン詳細取得
    if (req.method === 'GET') {
      const formatParam = req.query.format as string;

      // 領収書PDF取得
      if (formatParam === 'receipt') {
        if (checkinData.status !== 'PAID') {
          return res.status(400).json({ error: '決済済みのチェックインのみ領収書を発行できます' });
        }
        try {
          const { generateReceipt } = await import('../../server-lib/pdf.js');
          const userDoc = await db.collection(COLLECTIONS.USERS).doc(checkinData.userId).get();
          const user = userDoc.exists ? userDoc.data()! : { displayName: '利用者' };
          // 宛名（任意）。指定が無ければ利用者の表示名を使用
          const recipientName =
            typeof req.query.recipient === 'string' && req.query.recipient.trim()
              ? req.query.recipient.trim()
              : undefined;
          const pdf = await generateReceipt(
            { id, ...checkinData },
            { displayName: user.displayName },
            recipientName
          );

          // メール送信（?email=指定時）。未設定なら501で明示。
          const emailTo =
            typeof req.query.email === 'string' && req.query.email.trim()
              ? req.query.email.trim()
              : undefined;
          if (emailTo) {
            const { isEmailConfigured, sendEmailWithAttachment } = await import('../../server-lib/email.js');
            if (!isEmailConfigured()) {
              return res.status(501).json({ error: 'メール送信が未設定です（管理者にお問い合わせください）' });
            }
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailTo)) {
              return res.status(400).json({ error: 'メールアドレスの形式が正しくありません' });
            }
            try {
              await sendEmailWithAttachment({
                to: emailTo,
                subject: 'みんなの体育館 ご利用領収書',
                html:
                  '<p>みんなの体育館をご利用いただきありがとうございます。</p>' +
                  '<p>ご利用の領収書を添付いたします。</p>',
                attachment: { filename: `receipt_${id}.pdf`, contentBase64: pdf },
              });
              return res.status(200).json({ sent: true, email: emailTo });
            } catch (e) {
              console.error('Receipt email error:', e);
              return res.status(500).json({ error: 'メール送信に失敗しました' });
            }
          }

          return res.status(200).json({ pdf });
        } catch (e) {
          console.error('Receipt generation error:', e);
          return res.status(500).json({ error: 'Failed to generate receipt' });
        }
      }

      return res.status(200).json({ id: checkinDoc.id, ...checkinData });
    }

    // DELETE: チェックインキャンセル
    if (req.method === 'DELETE') {
      if (checkinData.status === 'CANCELLED') {
        return res.status(400).json({ error: 'この予約は既にキャンセル済みです' });
      }

      // キャンセル料の決まり（server-lib/cancelPolicy）:
      // 利用開始の 24 時間前までは無料（全額返金）。それを過ぎると 100%（返金なし）。開始後はキャンセル不可
      const { quoteCancel } = await import('../../server-lib/cancelPolicy.js');
      const quote = quoteCancel(checkinData);
      if (!quote.canCancel) {
        return res.status(400).json({ error: '利用開始時刻を過ぎているため、キャンセルできません' });
      }
      // キャンセル料がかかるのに、画面で料金の確認を済ませていない（確認中に無料の期限をまたいだ等）ときは、
      // 何もせずに金額を返して、もう一度確認してもらう
      if (quote.fee > 0 && req.query.acceptFee !== '1') {
        return res.status(409).json({
          error: `無料でキャンセルできる期限（利用開始の24時間前）を過ぎているため、キャンセル料 ¥${quote.fee.toLocaleString()}（利用料の100%）がかかります`,
          code: 'CANCEL_FEE_REQUIRED',
          cancelFee: quote.fee,
        });
      }

      // Stripe 自動返金（失敗したらキャンセル自体を止め、再試行できるようにする）。キャンセル料の分は返金しない
      const { refundCheckin } = await import('../../server-lib/refund.js');
      let refund: Awaited<ReturnType<typeof refundCheckin>> = { refunded: false, reason: 'cancel_fee' };
      if (quote.refund > 0) {
        try {
          refund = await refundCheckin(id, checkinData, quote.refund);
        } catch (e) {
          console.error('Refund error:', e);
          return res.status(500).json({
            error: '返金処理に失敗したため、キャンセルできませんでした。時間をおいて再度お試しいただくか、施設までお問い合わせください',
          });
        }
      }

      // 発行済みの暗証番号（RemoteLock）を無効化
      if (!checkinData.skipRemoteLock) {
        try {
          // 連続枠をまとめた鍵は、ほかの有効な予約が使っている間は残す
          const { releaseLockFor } = await import('../../server-lib/lockQueue.js');
          await releaseLockFor({ id, ...checkinData, status: 'CANCELLED' });
        } catch (e) {
          console.error('RemoteLock cancel error:', e);
        }
      }

      await checkinDoc.ref.update({
        status: 'CANCELLED',
        updatedAt: new Date().toISOString(),
        cancelledAt: new Date().toISOString(),
        // キャンセル料（税込）。0 より大きい予約は、キャンセル後も利用日の売上に「キャンセル料」として数える
        cancelFee: quote.fee,
        ...(refund.refunded
          ? { refundId: refund.refundId, refundAmount: refund.amount, refundedAt: new Date().toISOString() }
          : {}),
      });

      // キャンセル完了をLINEで通知
      try {
        const { notifyBookingCancelled } = await import('../../server-lib/notify.js');
        await notifyBookingCancelled(checkinData as Parameters<typeof notifyBookingCancelled>[0], {
          cancelFee: quote.fee,
          refundAmount: refund.refunded ? refund.amount ?? 0 : 0,
        });
      } catch (e) {
        console.error('notify error (cancel):', e);
      }

      return res.status(200).json({
        message: 'Cancelled successfully',
        refunded: refund.refunded,
        refundAmount: refund.amount ?? 0,
        cancelFee: quote.fee,
      });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    console.error('API Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
