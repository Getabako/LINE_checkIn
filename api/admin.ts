import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getDb, COLLECTIONS, type Query as DbQuery } from '../server-lib/db.js';
import { verifyLiffToken, isAdmin } from '../server-lib/auth.js';

async function verifyAdmin(req: VercelRequest): Promise<{ userId: string; lineUserId: string } | null> {
  const profile = await verifyLiffToken(req.headers.authorization);
  if (!profile) return null;

  // ADMIN_LINE_USER_IDS 未設定時は全員拒否（以前は全員許可だった）
  if (!(await isAdmin(profile.userId))) {
    return null;
  }

  // ユーザーID取得
  const db = getDb();
  const userSnapshot = await db.collection(COLLECTIONS.USERS)
    .where('lineUserId', '==', profile.userId)
    .limit(1)
    .get();

  if (userSnapshot.empty) return null;
  return { userId: userSnapshot.docs[0].id, lineUserId: profile.userId };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const action = req.query.action as string;
    if (!action) {
      return res.status(400).json({ error: 'Missing action parameter' });
    }

    const db = getDb();

    // ============ RPA向け 日次売上CSV（LINEログイン不要・専用トークンURL） ============
    if (action === 'salesCsv' && req.method === 'GET') {
      const { verifySalesExportToken, buildSalesCsv, buildUsageSalesCsv, yesterdayJst, SALES_CSV_MAX_DAYS } = await import('../server-lib/salesExport.js');
      if (!(await verifySalesExportToken(req.query.token as string | undefined))) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      // 日付の指定: &date=（1日）または &from=&to=（期間・両端を含む）。どちらも無ければ前日分。
      // 実在しない日付（2026-02-31 など）や逆転した期間は、黙って別の日を返さずエラーにする
      const isDate = (v: string) =>
        /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
      const q = (k: string) => ((req.query[k] as string) || '').trim();
      const given = ['date', 'from', 'to'].filter((k) => q(k));
      const bad = given.find((k) => !isDate(q(k)));
      if (bad) {
        return res.status(400).json({ error: `${bad} は 2026-12-01 の形式で指定してください` });
      }
      let from: string;
      let to: string;
      if (q('from') || q('to')) {
        from = q('from') || q('to');
        to = q('to') || (q('from') ? yesterdayJst() : from);
        if (!q('to') && to < from) to = from;
      } else {
        from = to = q('date') || yesterdayJst();
      }
      if (to < from) return res.status(400).json({ error: 'from は to 以前の日付にしてください' });
      const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000 + 1;
      if (days > SALES_CSV_MAX_DAYS) {
        return res.status(400).json({ error: `期間は ${SALES_CSV_MAX_DAYS} 日以内で指定してください` });
      }
      // 数え方: 既定は利用日（売上タブの日別と同じ数字）。&basis=payment で入金・返金の明細
      const basis = q('basis');
      if (basis && basis !== 'usage' && basis !== 'payment') {
        return res.status(400).json({ error: 'basis は usage か payment で指定してください' });
      }
      const byPayment = basis === 'payment';
      const csv = byPayment ? await buildSalesCsv(from, to) : await buildUsageSalesCsv(from, to);
      const prefix = byPayment ? 'payments' : 'sales';
      const fileName = from === to ? `${prefix}_${from}.csv` : `${prefix}_${from}_${to}.csv`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).send(csv);
    }

    // ============ お知らせ公開取得（認証不要） ============
    if (action === 'announcementsPublic' && req.method === 'GET') {
      const location = req.query.location as string | undefined;
      const today = new Date().toISOString().substring(0, 10);
      const snapshot = await db.collection(COLLECTIONS.ANNOUNCEMENTS).get();
      const items = snapshot.docs
        .map((doc) => ({ id: doc.id, ...doc.data() } as {
          id: string;
          isActive?: boolean;
          startDate?: string | null;
          endDate?: string | null;
          location?: string | null;
          priority?: string;
          createdAt?: string;
        }))
        .filter((a) => a.isActive !== false)
        .filter((a) => !a.startDate || a.startDate <= today)
        .filter((a) => !a.endDate || a.endDate >= today)
        .filter((a) => !location || !a.location || a.location === location)
        .sort((a, b) => {
          const order = { critical: 0, warning: 1, info: 2 } as Record<string, number>;
          const ap = order[a.priority || 'info'] ?? 9;
          const bp = order[b.priority || 'info'] ?? 9;
          if (ap !== bp) return ap - bp;
          return (b.createdAt || '').localeCompare(a.createdAt || '');
        });
      return res.status(200).json(items);
    }

    // ============ 施設プロフィール公開取得（認証不要） ============
    if (action === 'facilityProfiles' && req.method === 'GET') {
      const doc = await db.collection('settings').doc('facilityProfiles').get();
      return res.status(200).json(doc.exists ? doc.data() : {});
    }

    // ============ 料金マスタ公開取得（認証不要・表示用） ============
    if (action === 'pricePlans' && req.method === 'GET') {
      const { loadPriceTable } = await import('../server-lib/prices.js');
      const table = await loadPriceTable();
      return res.status(200).json(table);
    }

    // ============ 認証ユーザー向け（管理者でなくてもOK） ============
    if (action === 'applyMembership' && req.method === 'POST') {
      const profile = await verifyLiffToken(req.headers.authorization);
      if (!profile) return res.status(401).json({ error: 'Unauthorized' });
      const { memberTypeId, reason } = req.body || {};
      if (!memberTypeId) return res.status(400).json({ error: 'Missing memberTypeId' });

      // ユーザー特定
      const usersSnap = await db.collection(COLLECTIONS.USERS).where('lineUserId', '==', profile.userId).limit(1).get();
      if (usersSnap.empty) return res.status(404).json({ error: 'User not found' });
      const userId = usersSnap.docs[0].id;
      const displayName = (usersSnap.docs[0].data() as { displayName?: string }).displayName || profile.displayName || '';

      // 既存のpending申請があれば上書き
      const existing = await db.collection(COLLECTIONS.MEMBERSHIP_APPLICATIONS)
        .where('lineUserId', '==', profile.userId)
        .where('status', '==', 'pending').get();
      const now = new Date().toISOString();
      const batch = db.batch();
      existing.docs.forEach((d) => batch.delete(d.ref));
      const newRef = db.collection(COLLECTIONS.MEMBERSHIP_APPLICATIONS).doc();
      batch.set(newRef, {
        userId, lineUserId: profile.userId, displayName,
        memberTypeId, reason: reason || '',
        status: 'pending', createdAt: now,
      });
      await batch.commit();
      return res.status(201).json({ id: newRef.id });
    }

    if (action === 'myMembershipApplication' && req.method === 'GET') {
      const profile = await verifyLiffToken(req.headers.authorization);
      if (!profile) return res.status(401).json({ error: 'Unauthorized' });
      const snap = await db.collection(COLLECTIONS.MEMBERSHIP_APPLICATIONS)
        .where('lineUserId', '==', profile.userId)
        .where('status', '==', 'pending').limit(1).get();
      if (snap.empty) return res.status(200).json({ application: null });
      const doc = snap.docs[0];
      const data = doc.data() as { memberTypeId: string };
      const mt = await db.collection(COLLECTIONS.MEMBER_TYPES).doc(data.memberTypeId).get();
      return res.status(200).json({
        application: {
          id: doc.id, ...doc.data(),
          memberTypeName: mt.exists ? (mt.data() as { name?: string }).name : '',
        },
      });
    }

    if (action === 'cancelMembershipApplication' && req.method === 'DELETE') {
      const profile = await verifyLiffToken(req.headers.authorization);
      if (!profile) return res.status(401).json({ error: 'Unauthorized' });
      const snap = await db.collection(COLLECTIONS.MEMBERSHIP_APPLICATIONS)
        .where('lineUserId', '==', profile.userId)
        .where('status', '==', 'pending').get();
      const batch = db.batch();
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      return res.status(200).json({ message: 'Cancelled' });
    }

    // 会員退会（自分の有効な会員区分を解除）
    if (action === 'withdrawMembership' && req.method === 'DELETE') {
      const profile = await verifyLiffToken(req.headers.authorization);
      if (!profile) return res.status(401).json({ error: 'Unauthorized' });
      const snap = await db.collection(COLLECTIONS.USER_MEMBERSHIPS)
        .where('lineUserId', '==', profile.userId)
        .where('isActive', '==', true)
        .get();
      if (snap.empty) return res.status(200).json({ message: 'No active membership', withdrawn: 0 });
      const now = new Date().toISOString();
      // カードで毎月決済している月額会員は、自動更新を止める（次回更新日までは会員のまま。追加の請求はしない）
      let scheduled: string | null = null;
      const batch = db.batch();
      for (const d of snap.docs) {
        const subId = (d.data() as { stripeSubscriptionId?: string }).stripeSubscriptionId;
        if (subId) {
          const { cancelMembershipSubscription } = await import('../server-lib/billing.js');
          await cancelMembershipSubscription(subId, true);
          const after = await d.ref.get();
          scheduled = ((after.data() || {}) as { currentPeriodEnd?: string }).currentPeriodEnd || '';
        } else {
          batch.update(d.ref, { isActive: false, withdrawnAt: now, updatedAt: now });
        }
      }
      await batch.commit();
      return res.status(200).json({ message: 'Withdrawn', withdrawn: snap.size, endsOn: scheduled });
    }

    const admin = await verifyAdmin(req);
    if (!admin) {
      return res.status(403).json({ error: 'Forbidden: Admin access required' });
    }

    // ============ 管理者の管理（管理画面で追加・削除） ============
    if (action === 'adminUsers' && req.method === 'GET') {
      const { getAdminUserIds, getDashboardAdminUserIds } = await import('../server-lib/auth.js');
      const fixed = getAdminUserIds();
      const dashboard = await getDashboardAdminUserIds();
      const all = Array.from(new Set([...fixed, ...dashboard]));
      const snap = all.length
        ? await db.collection(COLLECTIONS.USERS).where('lineUserId', 'in', all).get()
        : { docs: [] as Array<{ id: string; data: () => Record<string, unknown> }> };
      const byLine = new Map<string, Record<string, unknown>>();
      for (const d of snap.docs) {
        const u = d.data();
        byLine.set(u.lineUserId as string, { id: d.id, ...u });
      }
      const items = all.map((lineUserId) => {
        const u = byLine.get(lineUserId);
        return {
          lineUserId,
          displayName: (u?.displayName as string) || '',
          name: (u?.name as string) || '',
          pictureUrl: (u?.pictureUrl as string) || '',
          fixed: fixed.includes(lineUserId),
          isSelf: lineUserId === admin.lineUserId,
        };
      });
      return res.status(200).json(items);
    }
    if (action === 'addAdminUser' && req.method === 'POST') {
      const { lineUserId } = req.body || {};
      if (!lineUserId || typeof lineUserId !== 'string') return res.status(400).json({ error: 'Missing lineUserId' });
      const u = await db.collection(COLLECTIONS.USERS).where('lineUserId', '==', lineUserId).get();
      if (u.empty) return res.status(404).json({ error: 'このユーザーはまだアプリを利用していません' });
      const { getDashboardAdminUserIds, saveDashboardAdminUserIds, isCurrentLoginUser } = await import('../server-lib/auth.js');
      // ログイン切り替え前の ID を登録しても、本人がいま開くミニアプリの ID とは一致せず管理画面が出ない
      if (!u.docs.some((d) => isCurrentLoginUser(d.data()))) {
        return res.status(400).json({ error: 'この方は、いまのミニアプリをまだ開いていません。一度開いてもらってから、もう一度検索して追加してください' });
      }
      const saved = await saveDashboardAdminUserIds([...(await getDashboardAdminUserIds()), lineUserId]);
      return res.status(200).json({ lineUserIds: saved });
    }
    if (action === 'removeAdminUser' && req.method === 'DELETE') {
      const lineUserId = req.query.lineUserId as string;
      if (!lineUserId) return res.status(400).json({ error: 'Missing lineUserId' });
      const { getAdminUserIds, getDashboardAdminUserIds, saveDashboardAdminUserIds } = await import('../server-lib/auth.js');
      if (getAdminUserIds().includes(lineUserId)) {
        return res.status(400).json({ error: 'この管理者はシステム設定で登録されているため、画面からは削除できません' });
      }
      if (lineUserId === admin.lineUserId) {
        return res.status(400).json({ error: '自分自身は削除できません。他の管理者に依頼してください' });
      }
      const saved = await saveDashboardAdminUserIds((await getDashboardAdminUserIds()).filter((id) => id !== lineUserId));
      return res.status(200).json({ lineUserIds: saved });
    }

    // ============ RPA向け売上CSV URL（管理者が確認・再発行） ============
    if (action === 'salesExportUrl' && (req.method === 'GET' || req.method === 'POST')) {
      const { getSalesExportToken, regenerateSalesExportToken } = await import('../server-lib/salesExport.js');
      const token = req.method === 'POST' ? await regenerateSalesExportToken() : await getSalesExportToken();
      const proto = (req.headers['x-forwarded-proto'] as string) || 'https';
      const base = process.env.NEXT_PUBLIC_BASE_URL || `${proto}://${req.headers.host}`;
      return res.status(200).json({ url: `${base}/api/admin?action=salesCsv&token=${token}` });
    }

    // ============ 会員種別申請（管理者） ============
    if (action === 'membershipApplications' && req.method === 'GET') {
      const status = (req.query.status as string) || 'pending';
      const snap = await db.collection(COLLECTIONS.MEMBERSHIP_APPLICATIONS)
        .where('status', '==', status).get();
      const items = snap.docs.map((d) => ({ id: d.id, ...d.data() })) as Array<{
        id: string; memberTypeId: string; createdAt?: string;
      }>;
      // memberType名を結合
      const typeIds = [...new Set(items.map((i) => i.memberTypeId))];
      const typeDocs = await Promise.all(typeIds.map((id) => db.collection(COLLECTIONS.MEMBER_TYPES).doc(id).get()));
      const typeMap = new Map(typeDocs.filter((d) => d.exists).map((d) => [d.id, (d.data() as { name?: string }).name || '']));
      const enriched = items.map((i) => ({ ...i, memberTypeName: typeMap.get(i.memberTypeId) || '' }))
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      return res.status(200).json(enriched);
    }

    if (action === 'approveMembershipApplication' && req.method === 'POST') {
      const { applicationId, startDate, endDate } = req.body || {};
      if (!applicationId) return res.status(400).json({ error: 'Missing applicationId' });
      const appRef = db.collection(COLLECTIONS.MEMBERSHIP_APPLICATIONS).doc(applicationId);
      const appDoc = await appRef.get();
      if (!appDoc.exists) return res.status(404).json({ error: 'Application not found' });
      const appData = appDoc.data() as { lineUserId: string; userId?: string; displayName?: string; memberTypeId: string; status: string };
      if (appData.status !== 'pending') return res.status(400).json({ error: 'Already reviewed' });

      const now = new Date().toISOString();
      // 既存のアクティブ会員を非アクティブ化
      const existing = await db.collection(COLLECTIONS.USER_MEMBERSHIPS)
        .where('lineUserId', '==', appData.lineUserId)
        .where('isActive', '==', true).get();
      const batch = db.batch();
      existing.docs.forEach((d) => batch.update(d.ref, { isActive: false, updatedAt: now }));
      // 新規メンバーシップ作成
      const newMemRef = db.collection(COLLECTIONS.USER_MEMBERSHIPS).doc();
      batch.set(newMemRef, {
        lineUserId: appData.lineUserId,
        userId: appData.userId || null,
        displayName: appData.displayName || null,
        memberTypeId: appData.memberTypeId,
        startDate: startDate || null,
        endDate: endDate || null,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      // 申請を承認済みに
      batch.update(appRef, { status: 'approved', reviewedAt: now, reviewedBy: admin.userId });
      await batch.commit();
      return res.status(200).json({ message: 'Approved', membershipId: newMemRef.id });
    }

    if (action === 'rejectMembershipApplication' && req.method === 'POST') {
      const { applicationId, rejectReason } = req.body || {};
      if (!applicationId) return res.status(400).json({ error: 'Missing applicationId' });
      await db.collection(COLLECTIONS.MEMBERSHIP_APPLICATIONS).doc(applicationId).update({
        status: 'rejected',
        rejectReason: rejectReason || '',
        reviewedAt: new Date().toISOString(),
        reviewedBy: admin.userId,
      });
      return res.status(200).json({ message: 'Rejected' });
    }

    // ============ イベント管理 ============
    if (action === 'createEvent' && req.method === 'POST') {
      const { title, description, location, facilityType, date, startTime, endTime, capacity, price, imageUrl } = req.body;
      if (!title || !date || !startTime || !endTime) {
        return res.status(400).json({ error: 'Missing required fields' });
      }
      const now = new Date().toISOString();
      const eventData = {
        title,
        description: description || '',
        location: location || 'ASP',
        facilityType: facilityType || 'GYM',
        date,
        startTime,
        endTime,
        capacity: capacity || 0,
        currentCount: 0,
        price: price || 0,
        imageUrl: imageUrl || null,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      const ref = await db.collection(COLLECTIONS.EVENTS).add(eventData);
      return res.status(201).json({ id: ref.id, ...eventData });
    }

    if (action === 'updateEvent' && req.method === 'PUT') {
      const { eventId, ...updates } = req.body;
      if (!eventId) return res.status(400).json({ error: 'Missing eventId' });
      updates.updatedAt = new Date().toISOString();
      await db.collection(COLLECTIONS.EVENTS).doc(eventId).update(updates);
      return res.status(200).json({ message: 'Updated' });
    }

    if (action === 'deleteEvent' && req.method === 'DELETE') {
      const eventId = req.query.eventId as string;
      if (!eventId) return res.status(400).json({ error: 'Missing eventId' });
      await db.collection(COLLECTIONS.EVENTS).doc(eventId).delete();
      return res.status(200).json({ message: 'Deleted' });
    }

    if (action === 'events' && req.method === 'GET') {
      const snapshot = await db.collection(COLLECTIONS.EVENTS).get();
      const events = snapshot.docs
        .map((doc) => ({ id: doc.id, ...doc.data() } as { id: string; date?: string }))
        .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
      return res.status(200).json(events);
    }

    // ============ 売上集計 (Phase 4) ============
    if (action === 'sales' && req.method === 'GET') {
      const period = req.query.period as string || 'daily';
      const from = req.query.from as string;
      const to = req.query.to as string;
      const year = req.query.year as string;
      const groupBy = req.query.groupBy as string;

      // 複合インデックス回避のため date 範囲のみでクエリし status はメモリでフィルタ
      let query = db.collection(COLLECTIONS.CHECKINS) as DbQuery;
      const effectiveFrom = from || (year ? `${year}-01-01` : '');
      const effectiveTo = to || (year ? `${year}-12-31` : '');
      if (effectiveFrom) query = query.where('date', '>=', effectiveFrom);
      if (effectiveTo) query = query.where('date', '<=', effectiveTo);

      const snapshot = await query.get();
      // 数え方は RPA 用の売上CSV と共通（server-lib/salesCore）。ここだけ条件を変えない
      const { summarizeSales } = await import('../server-lib/salesCore.js');
      const { loadOtherSales } = await import('../server-lib/salesExport.js');
      const { sales, totalCount, totalAmount, otherCount, otherAmount } = summarizeSales(
        snapshot.docs.map((doc) => doc.data()),
        { period, groupBy },
        await loadOtherSales(effectiveFrom || undefined, effectiveTo || undefined)
      );

      return res.status(200).json({
        period,
        groupBy: groupBy || period,
        sales,
        totalCount,
        totalAmount,
        otherCount,
        otherAmount,
      });
    }

    // ============ その他の売上（イベント参加費・登録料・更新料・月会費など） ============
    // 本システムで決済していない売上を、スタッフが入力する。売上タブ・経理用CSV・RPA用CSV の全部に出る
    if (action === 'otherSales' && req.method === 'GET') {
      const { loadOtherSales } = await import('../server-lib/salesExport.js');
      const list = await loadOtherSales((req.query.from as string) || undefined, (req.query.to as string) || undefined);
      list.sort((a, b) => `${b.date}|${b.id}`.localeCompare(`${a.date}|${a.id}`));
      return res.status(200).json(list);
    }

    if (action === 'createOtherSale' && req.method === 'POST') {
      const { OTHER_SALE_CATEGORIES, OTHER_SALE_PAY_METHODS } = await import('../server-lib/salesCore.js');
      const b = (req.body || {}) as Record<string, unknown>;
      const date = String(b.date || '').trim();
      const location = String(b.location || '').trim();
      const category = String(b.category || '').trim();
      const amount = Number(b.amount);
      const payMethod = String(b.payMethod || '').trim();
      const memo = String(b.memo || '').trim().slice(0, 200);
      const validDate =
        /^\d{4}-\d{2}-\d{2}$/.test(date) && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;
      if (!validDate) return res.status(400).json({ error: '日付を正しく入力してください' });
      if (location !== 'ASP' && location !== 'YABASE') return res.status(400).json({ error: '拠点を選んでください' });
      if (!OTHER_SALE_CATEGORIES[category]) return res.status(400).json({ error: '種別を選んでください' });
      if (!Number.isInteger(amount) || amount <= 0 || amount > 100_000_000) {
        return res.status(400).json({ error: '金額は 1 円以上の整数で入力してください' });
      }
      if (payMethod && !OTHER_SALE_PAY_METHODS.includes(payMethod)) {
        return res.status(400).json({ error: '受け取り方法を選び直してください' });
      }
      const now = new Date().toISOString();
      const ref = await db.collection(COLLECTIONS.OTHER_SALES).add({
        date, location, category, amount, payMethod, memo,
        createdBy: admin.userId, createdAt: now, updatedAt: now,
      });
      return res.status(200).json({ id: ref.id, date, location, category, amount, payMethod, memo });
    }

    if (action === 'deleteOtherSale' && req.method === 'DELETE') {
      const id = String(req.query.id || '').trim();
      if (!id) return res.status(400).json({ error: 'id が必要です' });
      const cur = await db.collection(COLLECTIONS.OTHER_SALES).doc(id).get();
      if (cur.exists && (cur.data() as { source?: string }).source === 'STRIPE') {
        return res.status(400).json({ error: 'カード・PayPay の決済から自動で入った売上は、ここでは消せません' });
      }
      await db.collection(COLLECTIONS.OTHER_SALES).doc(id).delete();
      return res.status(200).json({ message: 'Deleted' });
    }

    // ============ 領収書生成 (Phase 5) ============
    if (action === 'receipt' && req.method === 'POST') {
      const { checkinId } = req.body;
      if (!checkinId) return res.status(400).json({ error: 'Missing checkinId' });

      const checkinDoc = await db.collection(COLLECTIONS.CHECKINS).doc(checkinId).get();
      if (!checkinDoc.exists) return res.status(404).json({ error: 'Checkin not found' });

      const checkin = checkinDoc.data()!;
      const userDoc = await db.collection(COLLECTIONS.USERS).doc(checkin.userId).get();
      const user = userDoc.exists ? userDoc.data()! : { displayName: '利用者' };

      try {
        const { generateReceipt } = await import('../server-lib/pdf.js');
        const pdfBase64 = await generateReceipt(
          { id: checkinId, ...checkin },
          { displayName: user.displayName }
        );
        return res.status(200).json({ pdf: pdfBase64 });
      } catch (e) {
        console.error('Receipt generation error:', e);
        return res.status(500).json({ error: 'Failed to generate receipt' });
      }
    }

    // ============ 予約作成（管理者） ============
    // repeatEvery ('WEEKLY'|'BIWEEKLY') + repeatUntil (YYYY-MM-DD) を指定すると
    // 年度一括予約（同曜日・同時刻・同一PIN・同一groupId）として複数件を一括登録する。
    // 既存予約と重なる日はスキップし、結果サマリーを返す。
    if (action === 'createCheckin' && req.method === 'POST') {
      const { location, facilityType, date, startTime, duration, totalPrice, userId, displayName, skipRemoteLock, isInvoicePayment, repeatEvery, repeatUntil } = req.body;
      if (!location || !facilityType || !date || !startTime || !duration) {
        return res.status(400).json({ error: 'Missing required fields' });
      }

      // 対象日リストを作成（繰り返しなしなら1件）
      const MAX_OCCURRENCES = 60; // 週1×1年でも53回なので安全上限
      const targetDates: string[] = [date];
      if (repeatEvery && repeatUntil) {
        const stepDays = repeatEvery === 'BIWEEKLY' ? 14 : 7;
        const until = new Date(`${repeatUntil}T00:00:00+09:00`);
        const cursor = new Date(`${date}T00:00:00+09:00`);
        while (targetDates.length < MAX_OCCURRENCES) {
          cursor.setDate(cursor.getDate() + stepDays);
          if (cursor > until) break;
          const y = cursor.getFullYear();
          const m = String(cursor.getMonth() + 1).padStart(2, '0');
          const d = String(cursor.getDate()).padStart(2, '0');
          targetDates.push(`${y}-${m}-${d}`);
        }
      }

      // 重複チェック（TRAINING_SHARED は定員 10 まで OK）
      const SHARED_CAPACITY = 10;
      const newStart = parseInt(String(startTime).split(':')[0], 10);
      const newEnd = newStart + Number(duration);
      const checkOverlap = async (targetDate: string): Promise<boolean> => {
        const snap = await db.collection(COLLECTIONS.CHECKINS)
          .where('date', '==', targetDate)
          .get();
        const overlapping = snap.docs.filter((doc) => {
          const ex = doc.data();
          if (ex.location !== location) return false;
          if (ex.facilityType !== facilityType) return false;
          if (ex.status !== 'PENDING' && ex.status !== 'PAID') return false;
          const exStart = parseInt(String(ex.startTime).split(':')[0], 10);
          const exEnd = exStart + (ex.duration || 0);
          return newStart < exEnd && exStart < newEnd;
        });
        if (facilityType === 'TRAINING_SHARED') return overlapping.length >= SHARED_CAPACITY;
        return overlapping.length > 0;
      };

      // 単発予約は従来どおり重複でエラーに
      if (targetDates.length === 1 && await checkOverlap(date)) {
        return res.status(409).json({
          error: facilityType === 'TRAINING_SHARED'
            ? `${date} ${startTime}〜は定員に達しています`
            : `${date} ${startTime}〜は既に予約されています`,
        });
      }

      // ユーザー解決（未指定なら管理者自身の userId を使う）
      let targetUserId: string = userId || admin.userId;
      if (!userId && displayName) {
        // displayName が指定されている場合、マッチするユーザーを探す
        const userSnap = await db.collection(COLLECTIONS.USERS)
          .where('displayName', '==', displayName)
          .limit(1)
          .get();
        if (!userSnap.empty) targetUserId = userSnap.docs[0].id;
      }

      // 暗証番号: 鍵（RemoteLock）は予約を作ったあとにまとめて発行する（server-lib/lockQueue.ts）。
      // 繰り返し登録は全日程に鍵を発行する（番号は日ごとに別。RemoteLock が同じ番号の使い回しを受け付けないため）。
      // skipRemoteLock 指定時は従来どおり番号だけ割り当てる。
      const useLock = !skipRemoteLock;
      const fallbackPin: string = Math.floor(1000 + Math.random() * 9000).toString();
      let lockLabel = displayName || '';
      if (!lockLabel) {
        const uDoc = await db.collection(COLLECTIONS.USERS).doc(targetUserId).get();
        lockLabel = (uDoc.exists && (uDoc.data()?.displayName as string)) || 'Admin';
      }

      const now = new Date().toISOString();
      const isRepeat = targetDates.length > 1;
      const groupId = isRepeat ? `adm-rec-${Date.now()}` : null;
      const created: Array<{ id: string; date: string }> = [];
      const skippedDates: string[] = [];
      let firstCheckinId: string | null = null;

      for (const targetDate of targetDates) {
        // 繰り返しの2件目以降は重なった日をスキップして続行
        if (isRepeat && await checkOverlap(targetDate)) {
          skippedDates.push(targetDate);
          continue;
        }
        const checkinData = {
          userId: targetUserId,
          location,
          facilityType,
          date: targetDate,
          startTime,
          duration: Number(duration),
          totalPrice: Number(totalPrice) || 0,
          originalPrice: Number(totalPrice) || 0,
          memberDiscount: 0,
          memberTypeName: null,
          couponCode: null,
          couponId: null,
          couponDiscount: 0,
          pinCode: useLock ? '' : fallbackPin, // 鍵を発行しない場合のみ、全日程で同じ番号を割り当てる
          ...(useLock
            ? { lockState: 'PENDING', pinGroup: groupId, lockLabel }
            : {}),
          status: 'PAID',
          paymentId: null,
          isInvoicePayment: isInvoicePayment || false,
          paymentMethod: isInvoicePayment ? 'INVOICE' : null,
          skipRemoteLock: skipRemoteLock || false,
          groupId,
          recurringType: isRepeat ? (repeatEvery === 'BIWEEKLY' ? 'BIWEEKLY' : 'WEEKLY') : null,
          createdByAdmin: true,
          createdAt: now,
          updatedAt: now,
        };
        const ref = await db.collection(COLLECTIONS.CHECKINS).add(checkinData);
        created.push({ id: ref.id, date: targetDate });
        if (!firstCheckinId) firstCheckinId = ref.id;
      }

      if (created.length === 0) {
        return res.status(409).json({ error: 'すべての日程が既存予約と重なっていたため登録できませんでした' });
      }

      // 鍵を発行（時間内に終わらなかった分は pendingLocks として返し、画面側が続きを呼ぶ）
      let pinCode = fallbackPin;
      let pendingLocks = 0;
      let lockFailed = 0;
      if (useLock) {
        const { registerPendingLocks } = await import('../server-lib/lockQueue.js');
        const { notifyAdminRemoteLockFailure } = await import('../server-lib/notify.js');
        let notifiedFailure = false;
        const lock = await registerPendingLocks({
          budgetMs: 20000,
          priorityIds: created.map((c) => c.id),
          onFailure: async (c, pin, error) => {
            if (notifiedFailure) return; // 繰り返し登録で同じ通知を何十通も送らない
            notifiedFailure = true;
            await notifyAdminRemoteLockFailure({
              checkinId: c.id,
              location: c.location,
              facilityType: c.facilityType,
              date: c.date,
              startTime: c.startTime,
              duration: Number(c.duration),
              pinCode: pin,
              error,
              source: 'admin-createCheckin',
            });
          },
        });
        pendingLocks = lock.remaining;
        lockFailed = lock.failed;
        const firstDoc = firstCheckinId ? await db.collection(COLLECTIONS.CHECKINS).doc(firstCheckinId).get() : null;
        pinCode = (firstDoc?.exists && (firstDoc.data()?.pinCode as string)) || '';
      }

      // 利用者へ予約完了（利用開始案内）をLINE通知（繰り返しでも通知は初回分の1通のみ）
      // 鍵の発行に失敗して暗証番号が無いときは、開かない番号を案内しないよう送らない
      if (pinCode) {
        try {
          const { notifyBookingComplete } = await import('../server-lib/notify.js');
          if (firstCheckinId) await notifyBookingComplete(firstCheckinId);
        } catch (e) {
          console.error('notify error (admin createCheckin):', e);
        }
      }

      return res.status(201).json({
        id: firstCheckinId,
        createdCount: created.length,
        skippedDates,
        groupId,
        pinCode,
        pendingLocks,
        lockFailed,
        dates: created.map((c) => c.date),
      });
    }

    // ============ 鍵の登録待ちを進める（一括登録・繰り返し登録の続き） ============
    if (action === 'registerPendingLocks' && req.method === 'POST') {
      const { registerPendingLocks } = await import('../server-lib/lockQueue.js');
      const lock = await registerPendingLocks({ budgetMs: 20000, retryFailed: !!req.body?.retryFailed });
      return res.status(200).json(lock);
    }

    // ============ LaBOLA 予約CSVの取り込み ============
    if (action === 'importReservations' && req.method === 'POST') {
      const rows = Array.isArray(req.body?.rows) ? req.body.rows : null;
      const location = String(req.body?.location || '');
      const fromDate = String(req.body?.fromDate || '');
      if (!rows) return res.status(400).json({ error: 'Missing rows' });
      const { importLaboraReservations } = await import('../server-lib/laboraImport.js');
      try {
        const out = await importLaboraReservations({
          location,
          fromDate,
          rows,
          offset: Number(req.query.offset) || 0,
          limit: Number(req.query.limit) || rows.length,
        });
        return res.status(200).json(out);
      } catch (e) {
        return res.status(400).json({ error: (e as Error).message });
      }
    }

    // 取り込んだ予約の団体別まとめ（暗証番号・LINE連携の有無）
    if (action === 'laboraImportSummary' && req.method === 'GET') {
      const { summarizeLaboraImport } = await import('../server-lib/laboraImport.js');
      return res.status(200).json(await summarizeLaboraImport());
    }

    // ============ LINE未連携の団体と LINE アカウントの紐づけ ============
    if (action === 'linkLineAccount' && req.method === 'POST') {
      const { userId, lineUserDocId } = req.body || {};
      if (!userId || !lineUserDocId) return res.status(400).json({ error: 'Missing userId or lineUserDocId' });
      const { linkLineAccount } = await import('../server-lib/laboraImport.js');
      try {
        return res.status(200).json(await linkLineAccount(String(userId), String(lineUserDocId)));
      } catch (e) {
        return res.status(400).json({ error: (e as Error).message });
      }
    }
    if (action === 'unlinkLineAccount' && req.method === 'POST') {
      const { userId } = req.body || {};
      if (!userId) return res.status(400).json({ error: 'Missing userId' });
      const { unlinkLineAccount } = await import('../server-lib/laboraImport.js');
      try {
        await unlinkLineAccount(String(userId));
        return res.status(200).json({ message: 'Unlinked' });
      } catch (e) {
        return res.status(400).json({ error: (e as Error).message });
      }
    }

    // ============ 予約削除（管理者） ============
    if (action === 'deleteCheckin' && req.method === 'DELETE') {
      const checkinId = req.query.checkinId as string;
      if (!checkinId) return res.status(400).json({ error: 'Missing checkinId' });
      // 発行済みの暗証番号を無効化してから消す（消したあとも扉が開く状態を残さない）
      const target = await db.collection(COLLECTIONS.CHECKINS).doc(checkinId).get();
      if (target.exists) {
        try {
          const { releaseLockFor } = await import('../server-lib/lockQueue.js');
          await releaseLockFor({ id: checkinId, ...target.data()!, status: 'CANCELLED' });
        } catch (e) {
          console.error('RemoteLock release error (admin deleteCheckin):', e);
        }
      }
      await db.collection(COLLECTIONS.CHECKINS).doc(checkinId).delete();
      return res.status(200).json({ message: 'Deleted' });
    }

    // ============ 全額返金（決済のあとに、施設側の都合などで全額を返す） ============
    // アプリで決済した予約は Stripe で全額を返金する。旧システムで決済した予約（LaBOLA から取り込んだ分）は
    // 返金を旧システム側で行ってもらい、ここでは記録だけする。
    // キャンセル料をいただいた予約（キャンセル済み）も、キャンセル料をお返しするときはここで返金する。
    // 予約は「キャンセル」（キャンセル料 0）にして枠と暗証番号を空ける。売上タブ・RPA用CSV からは外れ、
    // 経理用CSV の一般明細では合計欄の下の「全額返金」の行、入金予定明細では返金日のマイナスの行に出る。
    if (action === 'refundCheckin' && req.method === 'POST') {
      const checkinId = String((req.body || {}).checkinId || '');
      if (!checkinId) return res.status(400).json({ error: 'Missing checkinId' });
      const ref = db.collection(COLLECTIONS.CHECKINS).doc(checkinId);
      const doc = await ref.get();
      if (!doc.exists) return res.status(404).json({ error: '予約が見つかりません' });
      const c = { id: checkinId, ...doc.data()! } as Record<string, any> & { id: string };
      const feeCancelled = c.status === 'CANCELLED' && Number(c.cancelFee) > 0;
      if (c.status !== 'PAID' && !feeCancelled) return res.status(400).json({ error: '支払い済みの予約だけ返金できます' });
      if (c.isInvoicePayment || c.paymentMethod === 'INVOICE') {
        return res.status(400).json({ error: '請求書払いの予約は返金の対象外です（請求を取り消してください）' });
      }
      const total = feeCancelled ? Number(c.cancelFee) || 0 : Number(c.totalPrice) || 0;
      if (!(total > 0)) return res.status(400).json({ error: '0 円の予約は返金できません' });

      const { refundCheckin } = await import('../server-lib/refund.js');
      let refund: Awaited<ReturnType<typeof refundCheckin>>;
      try {
        refund = await refundCheckin(checkinId, { ...c, status: 'PAID', totalPrice: total });
      } catch (e) {
        console.error('Refund error (admin):', e);
        return res.status(500).json({ error: '返金に失敗しました。時間をおいてもう一度お試しください' });
      }
      try {
        const { releaseLockFor } = await import('../server-lib/lockQueue.js');
        await releaseLockFor({ ...c, status: 'CANCELLED' } as Parameters<typeof releaseLockFor>[0]);
      } catch (e) {
        console.error('RemoteLock release error (admin refund):', e);
      }
      const now = new Date().toISOString();
      await ref.update({
        status: 'CANCELLED',
        cancelFee: 0,
        cancelledAt: now,
        refundByAdmin: true,
        refundAmount: total,
        refundedAt: now,
        refundId: refund.refundId || null,
        refundedBy: admin.userId,
        updatedAt: now,
      });
      return res.status(200).json({ refunded: refund.refunded, amount: total, onlineRefund: refund.refunded });
    }

    // ============ 予約一覧（カレンダー用） ============
    if (action === 'checkins' && req.method === 'GET') {
      const from = req.query.from as string;
      const to = req.query.to as string;

      // 複合インデックス回避のため date 範囲のみでクエリし、status はメモリ側でフィルタ
      let query = db.collection(COLLECTIONS.CHECKINS) as DbQuery;
      if (from) query = query.where('date', '>=', from);
      if (to) query = query.where('date', '<=', to);

      const snapshot = await query.get();
      const allCheckins = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })) as Array<Record<string, unknown>>;

      // カレンダーには有効な予約だけを出す。経理用CSV・明細CSVは withCancelled=1 を付けて、
      // キャンセルした予約（キャンセル料をいただいた分は売上に数える）も受け取る
      const withCancelled = req.query.withCancelled === '1';
      const checkins = allCheckins.filter((c) =>
        c.status === 'PENDING' || c.status === 'PAID' || (withCancelled && c.status === 'CANCELLED')
      );

      // ユーザー名を付与
      const userIds = [...new Set(checkins.map((c) => c.userId as string).filter(Boolean))];
      const userDocs = await Promise.all(
        userIds.map((id) => db.collection(COLLECTIONS.USERS).doc(id).get())
      );
      const userMap = new Map(userDocs.filter((d) => d.exists).map((d) => [d.id, d.data()]));

      const enriched = checkins.map((c) => ({
        ...c,
        displayName: userMap.get(c.userId as string)?.displayName || '不明',
        // 経理用CSV用: 氏名（担当者名）と請求先
        userName: userMap.get(c.userId as string)?.name || '',
        billingName: userMap.get(c.userId as string)?.billingName || '',
      }));

      return res.status(200).json(enriched);
    }

    // ============ 登録一覧 ============
    if (action === 'eventRegistrations' && req.method === 'GET') {
      const eventId = req.query.eventId as string;
      if (!eventId) return res.status(400).json({ error: 'Missing eventId' });
      const snapshot = await db.collection(COLLECTIONS.EVENT_REGISTRATIONS)
        .where('eventId', '==', eventId)
        .get();
      const regs = snapshot.docs
        .map((doc) => ({ id: doc.id, ...doc.data() } as { id: string; createdAt?: string; status?: string }))
        .filter((r) => r.status !== 'PENDING') // 決済待ち（まだ申込みが確定していない）は出さない
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      return res.status(200).json(regs);
    }

    // ============ クーポン管理 ============
    if (action === 'coupons' && req.method === 'GET') {
      const snapshot = await db.collection(COLLECTIONS.COUPONS).get();
      const items = snapshot.docs
        .map((doc) => ({ id: doc.id, ...doc.data() } as { id: string; createdAt?: string }))
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      return res.status(200).json(items);
    }

    if (action === 'createCoupon' && req.method === 'POST') {
      const { code, description, discountType, discountValue, locationFilter, validFrom, validUntil, maxUses, isActive } = req.body;
      if (!code || !discountType || discountValue === undefined) {
        return res.status(400).json({ error: 'Missing code/discountType/discountValue' });
      }
      const normalizedCode = String(code).toUpperCase().trim();
      // 重複チェック
      const dup = await db.collection(COLLECTIONS.COUPONS).where('code', '==', normalizedCode).limit(1).get();
      if (!dup.empty) return res.status(409).json({ error: `コード "${normalizedCode}" は既に存在します` });

      const now = new Date().toISOString();
      const data = {
        code: normalizedCode,
        description: description || '',
        discountType,
        discountValue: Number(discountValue),
        locationFilter: locationFilter || null,
        validFrom: validFrom || null,
        validUntil: validUntil || null,
        maxUses: maxUses ? Number(maxUses) : null,
        usedCount: 0,
        isActive: isActive !== false,
        createdAt: now,
        updatedAt: now,
      };
      const ref = await db.collection(COLLECTIONS.COUPONS).add(data);
      return res.status(201).json({ id: ref.id, ...data });
    }

    if (action === 'updateCoupon' && req.method === 'PUT') {
      const { couponId, ...updates } = req.body;
      if (!couponId) return res.status(400).json({ error: 'Missing couponId' });
      if (updates.code) updates.code = String(updates.code).toUpperCase().trim();
      updates.updatedAt = new Date().toISOString();
      await db.collection(COLLECTIONS.COUPONS).doc(couponId).update(updates);
      return res.status(200).json({ message: 'Updated' });
    }

    if (action === 'deleteCoupon' && req.method === 'DELETE') {
      const couponId = req.query.couponId as string;
      if (!couponId) return res.status(400).json({ error: 'Missing couponId' });
      await db.collection(COLLECTIONS.COUPONS).doc(couponId).delete();
      return res.status(200).json({ message: 'Deleted' });
    }

    // ============ 施設プロフィールの保存（管理者） ============
    if (action === 'updateFacilityProfiles' && (req.method === 'PUT' || req.method === 'POST')) {
      const profiles = req.body || {};
      await db
        .collection('settings')
        .doc('facilityProfiles')
        .set({ ...profiles, updatedAt: new Date().toISOString() }, { merge: false });
      return res.status(200).json(profiles);
    }

    // ============ 料金マスタの保存（管理者） ============
    if (action === 'updatePricePlans' && (req.method === 'PUT' || req.method === 'POST')) {
      const { savePriceTable } = await import('../server-lib/prices.js');
      const saved = await savePriceTable(req.body || {});
      return res.status(200).json(saved);
    }

    // ============ 自動通知文の設定（管理者編集可） ============
    if (action === 'notificationSettings' && req.method === 'GET') {
      const { getNotificationTemplates } = await import('../server-lib/notify.js');
      const templates = await getNotificationTemplates();
      return res.status(200).json(templates);
    }
    if (action === 'updateNotificationSettings' && (req.method === 'PUT' || req.method === 'POST')) {
      const { saveNotificationTemplates } = await import('../server-lib/notify.js');
      const { bookingComplete, bookingCancelled, eventComplete, enabled } = req.body || {};
      const patch: Record<string, unknown> = {};
      if (typeof bookingComplete === 'string') patch.bookingComplete = bookingComplete;
      if (typeof bookingCancelled === 'string') patch.bookingCancelled = bookingCancelled;
      if (typeof eventComplete === 'string') patch.eventComplete = eventComplete;
      if (typeof enabled === 'boolean') patch.enabled = enabled;
      const saved = await saveNotificationTemplates(patch);
      return res.status(200).json(saved);
    }

    // 自分(管理者)に会員区分を付与（ユーザー検索を介さないクイック付与）
    if (action === 'assignSelfMembership' && req.method === 'POST') {
      const { memberTypeId, startDate, endDate } = req.body;
      if (!memberTypeId) return res.status(400).json({ error: 'Missing memberTypeId' });

      const adminUserDoc = await db.collection(COLLECTIONS.USERS).doc(admin.userId).get();
      const adminUser = adminUserDoc.data() || { displayName: '管理者' };

      // 既存のアクティブ会員を非アクティブ化
      const existing = await db.collection(COLLECTIONS.USER_MEMBERSHIPS)
        .where('lineUserId', '==', admin.lineUserId)
        .where('isActive', '==', true)
        .get();
      const batch = db.batch();
      existing.docs.forEach((d) => batch.update(d.ref, { isActive: false, updatedAt: new Date().toISOString() }));
      await batch.commit();

      const now = new Date().toISOString();
      const data = {
        lineUserId: admin.lineUserId,
        userId: admin.userId,
        displayName: adminUser.displayName || '管理者',
        memberTypeId,
        startDate: startDate || null,
        endDate: endDate || null,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      const ref = await db.collection(COLLECTIONS.USER_MEMBERSHIPS).add(data);
      return res.status(201).json({ id: ref.id, ...data });
    }

    // ============ 会員種別マスタ ============
    if (action === 'memberTypes' && req.method === 'GET') {
      const snapshot = await db.collection(COLLECTIONS.MEMBER_TYPES).get();
      const items = snapshot.docs
        .map((doc) => ({ id: doc.id, ...doc.data() } as { id: string; sortOrder?: number }))
        .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));
      return res.status(200).json(items);
    }

    if (action === 'createMemberType' && req.method === 'POST') {
      const { code, name, description, discountType, discountValue, monthlyFee, sortOrder, isActive, selfSignup } = req.body;
      if (!code || !name) return res.status(400).json({ error: 'Missing code or name' });
      const now = new Date().toISOString();
      const data = {
        code,
        name,
        description: description || '',
        discountType: discountType || 'NONE',
        discountValue: Number(discountValue) || 0,
        monthlyFee: Number(monthlyFee) || 0,
        selfSignup: selfSignup === true,
        sortOrder: Number(sortOrder) || 0,
        isActive: isActive !== false,
        createdAt: now,
        updatedAt: now,
      };
      const ref = await db.collection(COLLECTIONS.MEMBER_TYPES).add(data);
      return res.status(201).json({ id: ref.id, ...data });
    }

    if (action === 'updateMemberType' && req.method === 'PUT') {
      const { memberTypeId, ...updates } = req.body;
      if (!memberTypeId) return res.status(400).json({ error: 'Missing memberTypeId' });
      updates.updatedAt = new Date().toISOString();
      await db.collection(COLLECTIONS.MEMBER_TYPES).doc(memberTypeId).update(updates);
      return res.status(200).json({ message: 'Updated' });
    }

    if (action === 'deleteMemberType' && req.method === 'DELETE') {
      const memberTypeId = req.query.memberTypeId as string;
      if (!memberTypeId) return res.status(400).json({ error: 'Missing memberTypeId' });
      await db.collection(COLLECTIONS.MEMBER_TYPES).doc(memberTypeId).delete();
      return res.status(200).json({ message: 'Deleted' });
    }

    // ============ ユーザー検索（会員付与用） ============
    if (action === 'users' && req.method === 'GET') {
      const search = ((req.query.search as string) || '').trim();
      const snapshot = await db.collection(COLLECTIONS.USERS).limit(1000).get();
      let users = snapshot.docs
        .map((doc) => ({ id: doc.id, ...doc.data() } as { id: string; lineUserId: string; displayName: string; name?: string; kana?: string; customerNumber?: string; deletedAt?: string }))
        .filter((u) => !u.deletedAt); // 退会済みは一覧に出さない
      if (req.query.lineOnly === '1') {
        users = users
          .filter((u) => !!u.lineUserId)
          .sort((a, b) => String((b as { createdAt?: string }).createdAt || '').localeCompare(String((a as { createdAt?: string }).createdAt || '')));
      }
      if (search) {
        const q = search.toLowerCase();
        users = users.filter((u) =>
          (u.displayName || '').toLowerCase().includes(q) ||
          (u.name || '').toLowerCase().includes(q) ||
          (u.kana || '').toLowerCase().includes(q) ||
          ((u as { lineDisplayName?: string }).lineDisplayName || '').toLowerCase().includes(q) ||
          (u.customerNumber || '').toLowerCase().includes(q) ||
          (u.lineUserId || '').toLowerCase().includes(q)
        );
      }
      // 管理者に追加できる人の候補: いまのミニアプリを開いたことがある人だけ。同じ人の重複記録は 1 件にまとめ、最近開いた順に並べる
      if (req.query.adminCandidates === '1') {
        const { isCurrentLoginUser } = await import('../server-lib/auth.js');
        const lastSeen = (u: object) => String((u as { updatedAt?: string }).updatedAt || '');
        const byLine = new Map<string, (typeof users)[number]>();
        for (const u of users) {
          if (!u.lineUserId || !isCurrentLoginUser(u as { updatedAt?: string })) continue;
          const prev = byLine.get(u.lineUserId);
          if (!prev || lastSeen(u) > lastSeen(prev)) byLine.set(u.lineUserId, u);
        }
        users = Array.from(byLine.values()).sort((a, b) => lastSeen(b).localeCompare(lastSeen(a)));
      }
      users = users.slice(0, 200);
      return res.status(200).json(users);
    }

    // ============ ユーザー退会（管理者・ソフト削除） ============
    // 過去の予約・売上履歴を壊さないため、ユーザー本体は deletedAt を付けて一覧から除外し、
    // アクティブな会員区分をすべて解除する。
    if (action === 'deleteUser' && req.method === 'DELETE') {
      const userId = req.query.userId as string;
      if (!userId) return res.status(400).json({ error: 'Missing userId' });
      const ref = db.collection(COLLECTIONS.USERS).doc(userId);
      const doc = await ref.get();
      if (!doc.exists) return res.status(404).json({ error: 'User not found' });
      const u = doc.data() as { lineUserId?: string };
      const nowIso = new Date().toISOString();

      // アクティブ会員区分を解除（userId 紐付け / lineUserId 紐付けの両方）
      const batch = db.batch();
      const byUser = await db.collection(COLLECTIONS.USER_MEMBERSHIPS)
        .where('userId', '==', userId).where('isActive', '==', true).get();
      byUser.docs.forEach((d) => batch.update(d.ref, { isActive: false, updatedAt: nowIso }));
      if (u.lineUserId) {
        const byLine = await db.collection(COLLECTIONS.USER_MEMBERSHIPS)
          .where('lineUserId', '==', u.lineUserId).where('isActive', '==', true).get();
        byLine.docs.forEach((d) => {
          if (!byUser.docs.some((x) => x.id === d.id)) {
            batch.update(d.ref, { isActive: false, updatedAt: nowIso });
          }
        });
      }
      batch.update(ref, { deletedAt: nowIso, updatedAt: nowIso });
      await batch.commit();
      return res.status(200).json({ message: 'Withdrawn', deletedAt: nowIso });
    }

    // ユーザー情報の編集（氏名・電話・会員番号など）
    if (action === 'updateUser' && req.method === 'PUT') {
      const { userId, displayName, name, kana, phone, mobile, email, customerNumber, billingName } = req.body || {};
      if (!userId) return res.status(400).json({ error: 'Missing userId' });
      const ref = db.collection(COLLECTIONS.USERS).doc(userId);
      const doc = await ref.get();
      if (!doc.exists) return res.status(404).json({ error: 'User not found' });
      const patch: Record<string, string> = { updatedAt: new Date().toISOString() };
      if (displayName !== undefined) patch.displayName = String(displayName);
      if (name !== undefined) patch.name = String(name);
      if (kana !== undefined) patch.kana = String(kana);
      if (phone !== undefined) patch.phone = String(phone);
      if (mobile !== undefined) patch.mobile = String(mobile);
      if (email !== undefined) patch.email = String(email);
      if (customerNumber !== undefined) patch.customerNumber = String(customerNumber);
      // 請求先（経理用CSVの定期明細で、団体の見出しに使う名前）
      if (billingName !== undefined) patch.billingName = String(billingName).trim();
      await ref.update(patch);
      const updatedDoc = await ref.get();
      return res.status(200).json({ id: updatedDoc.id, ...updatedDoc.data() });
    }

    // ============ ユーザー会員区分の管理 ============
    if (action === 'memberships' && req.method === 'GET') {
      const snapshot = await db.collection(COLLECTIONS.USER_MEMBERSHIPS)
        .where('isActive', '==', true)
        .get();
      const items = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })) as Array<{ id: string; memberTypeId: string; createdAt?: string }>;

      // memberType と user を join
      const typeIds = [...new Set(items.map((i) => i.memberTypeId))];
      const typeDocs = await Promise.all(typeIds.map((id) => db.collection(COLLECTIONS.MEMBER_TYPES).doc(id).get()));
      const typeMap = new Map(typeDocs.filter((d) => d.exists).map((d) => [d.id, d.data()]));

      const enriched = items
        .map((m) => ({
          ...m,
          memberTypeName: (typeMap.get(m.memberTypeId) as { name?: string } | undefined)?.name || '',
        }))
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      return res.status(200).json(enriched);
    }

    if (action === 'assignMembership' && req.method === 'POST') {
      const { lineUserId, userId, displayName, memberTypeId, startDate, endDate } = req.body;
      // LINE未連携（Laboraインポート等）のユーザーは userId のみで付与できる
      if ((!lineUserId && !userId) || !memberTypeId) {
        return res.status(400).json({ error: 'Missing lineUserId/userId or memberTypeId' });
      }

      // 既存のアクティブ会員を非アクティブ化（1ユーザー1会員）
      const batch = db.batch();
      const nowIso = new Date().toISOString();
      const seen = new Set<string>();
      if (lineUserId) {
        const byLine = await db.collection(COLLECTIONS.USER_MEMBERSHIPS)
          .where('lineUserId', '==', lineUserId).where('isActive', '==', true).get();
        byLine.docs.forEach((d) => { seen.add(d.id); batch.update(d.ref, { isActive: false, updatedAt: nowIso }); });
      }
      if (userId) {
        const byUser = await db.collection(COLLECTIONS.USER_MEMBERSHIPS)
          .where('userId', '==', userId).where('isActive', '==', true).get();
        byUser.docs.forEach((d) => { if (!seen.has(d.id)) batch.update(d.ref, { isActive: false, updatedAt: nowIso }); });
      }
      await batch.commit();

      const now = new Date().toISOString();
      const data = {
        lineUserId: lineUserId || null,
        userId: userId || null,
        displayName: displayName || null,
        memberTypeId,
        startDate: startDate || null,
        endDate: endDate || null,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      const ref = await db.collection(COLLECTIONS.USER_MEMBERSHIPS).add(data);
      return res.status(201).json({ id: ref.id, ...data });
    }

    if (action === 'revokeMembership' && req.method === 'DELETE') {
      const membershipId = req.query.membershipId as string;
      if (!membershipId) return res.status(400).json({ error: 'Missing membershipId' });
      // カードで毎月決済している月額会員は、定期課金もここで止める（外したあとに請求が続かないように）
      const target = await db.collection(COLLECTIONS.USER_MEMBERSHIPS).doc(membershipId).get();
      const subId = target.exists ? (target.data() as { stripeSubscriptionId?: string }).stripeSubscriptionId : undefined;
      if (subId) {
        const { cancelMembershipSubscription } = await import('../server-lib/billing.js');
        await cancelMembershipSubscription(subId, false);
      }
      await db.collection(COLLECTIONS.USER_MEMBERSHIPS).doc(membershipId).update({
        isActive: false,
        updatedAt: new Date().toISOString(),
      });
      return res.status(200).json({ message: 'Revoked' });
    }

    // ============ Labora CSVインポート ============
    // 受信形式: { rows: Array<{ customerType, customerNumber, displayName, name, kana, phone, mobile, email, postalCode, address, gender, birthday, occupation, registeredAt }> }
    if (action === 'importCustomers' && req.method === 'POST') {
      const rows = Array.isArray(req.body?.rows) ? req.body.rows : null;
      if (!rows) return res.status(400).json({ error: 'Missing rows' });

      // 会員種別マップを作成（code -> id）
      const mtSnap = await db.collection(COLLECTIONS.MEMBER_TYPES).get();
      const codeToTypeId = new Map<string, string>();
      mtSnap.docs.forEach((d) => {
        const data = d.data() as { code?: string };
        if (data.code) codeToTypeId.set(data.code, d.id);
      });

      // Labora顧客タイプ → 会員種別code マッピング
      const mapCustomerTypeToCode = (t: string): string => {
        const v = (t || '').trim();
        if (v === 'S-01') return 'S-01';
        if (v === 'TR-00' || v === 'T-00') return 'TR-00';
        if (v === 'TR-01' || v === 'T-01') return 'TR-01';
        if (v === 'その他') return 'OTHER';
        if (v === '学生会員' || v === 'マンスリーサブスク会員') return 'STUDENT';
        // 通常会員・ビジター・空欄 → GENERAL
        return 'GENERAL';
      };

      // 電話番号正規化（ハイフン/全角/空白除去、先頭0確保）
      const normPhone = (s: string): string => {
        if (!s) return '';
        const z = s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
        return z.replace(/[^0-9]/g, '');
      };

      // 既存usersをロードしてphone索引を作成
      const usersSnap = await db.collection(COLLECTIONS.USERS).get();
      const phoneToUserId = new Map<string, string>();
      const customerNoToUserId = new Map<string, string>();
      usersSnap.docs.forEach((d) => {
        const u = d.data() as { phone?: string; mobile?: string; customerNumber?: string };
        const p1 = normPhone(u.phone || '');
        const p2 = normPhone(u.mobile || '');
        if (p1) phoneToUserId.set(p1, d.id);
        if (p2) phoneToUserId.set(p2, d.id);
        if (u.customerNumber) customerNoToUserId.set(u.customerNumber, d.id);
      });

      // 既存メンバーシップ（lineUserIdまたはuserIdベース）
      const memSnap = await db.collection(COLLECTIONS.USER_MEMBERSHIPS)
        .where('isActive', '==', true).get();
      const activeMembershipByUserKey = new Map<string, { id: string; memberTypeId: string }>();
      memSnap.docs.forEach((d) => {
        const m = d.data() as { lineUserId?: string; userId?: string; memberTypeId?: string };
        const key = m.lineUserId || m.userId || '';
        if (key && m.memberTypeId) activeMembershipByUserKey.set(key, { id: d.id, memberTypeId: m.memberTypeId });
      });

      const now = new Date().toISOString();
      let created = 0, updated = 0, membershipsAssigned = 0, skipped = 0;
      const errors: string[] = [];

      // チャンク処理（Vercelタイムアウト回避のため offset/limit 指定可能）
      const offset = Number(req.query.offset) || 0;
      const limit = Number(req.query.limit) || rows.length;
      const targetRows = rows.slice(offset, offset + limit);

      for (const raw of targetRows) {
        try {
          const customerNumber = String(raw.customerNumber || '').trim();
          const phone = normPhone(raw.mobile || raw.phone || '');
          const code = mapCustomerTypeToCode(raw.customerType);
          const memberTypeId = codeToTypeId.get(code);

          // ユーザー特定
          let userId: string | undefined;
          if (phone) userId = phoneToUserId.get(phone);
          if (!userId && customerNumber) userId = customerNoToUserId.get(customerNumber);

          const userPayload = {
            displayName: raw.displayName || raw.name || '',
            name: raw.name || '',
            kana: raw.kana || '',
            phone: raw.phone || '',
            mobile: raw.mobile || '',
            email: raw.email || '',
            postalCode: raw.postalCode || '',
            address: raw.address || '',
            gender: raw.gender || '',
            birthday: raw.birthday || '',
            occupation: raw.occupation || '',
            customerNumber,
            customerType: raw.customerType || '',
            laboraRegisteredAt: raw.registeredAt || '',
            isImported: true,
            updatedAt: now,
          };

          if (userId) {
            await db.collection(COLLECTIONS.USERS).doc(userId).update(userPayload);
            updated++;
          } else {
            const ref = await db.collection(COLLECTIONS.USERS).add({
              ...userPayload,
              lineUserId: null,
              pictureUrl: null,
              createdAt: now,
            });
            userId = ref.id;
            if (phone) phoneToUserId.set(phone, userId);
            if (customerNumber) customerNoToUserId.set(customerNumber, userId);
            created++;
          }

          // 会員種別を付与（GENERAL以外、または既存付与と異なる場合）
          if (memberTypeId) {
            const existing = activeMembershipByUserKey.get(userId);
            if (!existing || existing.memberTypeId !== memberTypeId) {
              // 既存を非アクティブ化
              if (existing) {
                await db.collection(COLLECTIONS.USER_MEMBERSHIPS).doc(existing.id).update({
                  isActive: false, updatedAt: now,
                });
              }
              // GENERALは敢えてレコード作らない（基準料金のため）
              if (code !== 'GENERAL') {
                const ref = await db.collection(COLLECTIONS.USER_MEMBERSHIPS).add({
                  lineUserId: null,
                  userId,
                  displayName: userPayload.displayName,
                  memberTypeId,
                  startDate: null,
                  endDate: null,
                  isActive: true,
                  createdAt: now,
                  updatedAt: now,
                });
                activeMembershipByUserKey.set(userId, { id: ref.id, memberTypeId });
                membershipsAssigned++;
              }
            }
          } else if (code !== 'GENERAL') {
            errors.push(`memberType not found for code=${code} (customer ${customerNumber})`);
          }
        } catch (e: unknown) {
          skipped++;
          errors.push(`row ${raw.customerNumber}: ${(e as Error).message}`);
        }
      }

      const processed = offset + targetRows.length;
      const hasMore = processed < rows.length;
      return res.status(200).json({
        total: rows.length, processed, hasMore, nextOffset: hasMore ? processed : null,
        created, updated, membershipsAssigned, skipped,
        errors: errors.slice(0, 20),
      });
    }

    // ============ お知らせ管理 ============
    if (action === 'announcements' && req.method === 'GET') {
      const snapshot = await db.collection(COLLECTIONS.ANNOUNCEMENTS).get();
      const items = snapshot.docs
        .map((doc) => ({ id: doc.id, ...doc.data() } as { id: string; createdAt?: string }))
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      return res.status(200).json(items);
    }

    if (action === 'createAnnouncement' && req.method === 'POST') {
      const { title, body, location, priority, startDate, endDate, isActive } = req.body;
      if (!title || !body) return res.status(400).json({ error: 'Missing title or body' });
      const now = new Date().toISOString();
      const data = {
        title,
        body,
        location: location || null,
        priority: priority || 'info',
        startDate: startDate || null,
        endDate: endDate || null,
        isActive: isActive !== false,
        createdAt: now,
        updatedAt: now,
      };
      const ref = await db.collection(COLLECTIONS.ANNOUNCEMENTS).add(data);
      return res.status(201).json({ id: ref.id, ...data });
    }

    if (action === 'updateAnnouncement' && req.method === 'PUT') {
      const { announcementId, ...updates } = req.body;
      if (!announcementId) return res.status(400).json({ error: 'Missing announcementId' });
      updates.updatedAt = new Date().toISOString();
      await db.collection(COLLECTIONS.ANNOUNCEMENTS).doc(announcementId).update(updates);
      return res.status(200).json({ message: 'Updated' });
    }

    if (action === 'deleteAnnouncement' && req.method === 'DELETE') {
      const announcementId = req.query.announcementId as string;
      if (!announcementId) return res.status(400).json({ error: 'Missing announcementId' });
      await db.collection(COLLECTIONS.ANNOUNCEMENTS).doc(announcementId).delete();
      return res.status(200).json({ message: 'Deleted' });
    }

    // ============ スタッフ入館（業者・清掃のシルバー人材など：曜日・時間帯限定PIN） ============
    if (action === 'staffAccesses' && req.method === 'GET') {
      const snapshot = await db.collection(COLLECTIONS.STAFF_ACCESSES).get();
      const items = snapshot.docs
        .map((doc) => ({ id: doc.id, ...doc.data() } as { id: string; createdAt?: string; status?: string }))
        .filter((a) => a.status !== 'DELETED')
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      return res.status(200).json(items);
    }

    if (action === 'createStaffAccess' && req.method === 'POST') {
      const { name, kind, location, doors, startDate, endDate, days, startTime, endTime, note } = req.body || {};
      const VALID_DOORS = ['ENTRANCE', 'GYM', 'TRAINING', 'YABASE'];
      const VALID_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
      const isYmd = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
      const isHm = (v: unknown) => typeof v === 'string' && /^\d{2}:\d{2}$/.test(v);
      if (!name || !location || !isYmd(startDate) || !isYmd(endDate) || !isHm(startTime) || !isHm(endTime)) {
        return res.status(400).json({ error: '名前・拠点・期間・時間帯を入力してください' });
      }
      if (endDate < startDate) return res.status(400).json({ error: '終了日は開始日以降にしてください' });
      if (endTime <= startTime) return res.status(400).json({ error: '終了時刻は開始時刻より後にしてください' });
      const doorList: string[] = Array.isArray(doors) ? doors.filter((d: string) => VALID_DOORS.includes(d)) : [];
      const dayList: string[] = Array.isArray(days) ? days.filter((d: string) => VALID_DAYS.includes(d)) : [];
      if (doorList.length === 0) return res.status(400).json({ error: 'ドアを1つ以上選んでください' });
      if (dayList.length === 0) return res.status(400).json({ error: '曜日を1つ以上選んでください' });

      const { createStaffAccess, isRemoteLockConfigured } = await import('../server-lib/remotelock.js');
      if (!isRemoteLockConfigured()) return res.status(501).json({ error: 'RemoteLock が設定されていません' });
      let lock;
      try {
        lock = await createStaffAccess({
          name: String(name),
          doors: doorList as import('../server-lib/remotelock.js').StaffDoor[],
          startDate, endDate,
          days: dayList as import('../server-lib/remotelock.js').Weekday[],
          startTime, endTime,
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error('RemoteLock error (createStaffAccess):', e);
        return res.status(502).json({ error: `カギの発行に失敗しました: ${msg}` });
      }

      const now = new Date().toISOString();
      const data = {
        name: String(name),
        kind: kind || 'OTHER',
        location,
        doors: doorList,
        startDate, endDate,
        days: dayList,
        startTime, endTime,
        pinCode: lock.pinCode,
        accessPersonId: lock.accessPersonId,
        scheduleId: lock.scheduleId,
        status: 'ACTIVE',
        note: note || null,
        createdBy: admin.lineUserId,
        createdAt: now,
        updatedAt: now,
      };
      const ref = await db.collection(COLLECTIONS.STAFF_ACCESSES).add(data);
      return res.status(201).json({ id: ref.id, ...data });
    }

    if (action === 'deleteStaffAccess' && req.method === 'DELETE') {
      const staffAccessId = req.query.staffAccessId as string;
      if (!staffAccessId) return res.status(400).json({ error: 'Missing staffAccessId' });
      const doc = await db.collection(COLLECTIONS.STAFF_ACCESSES).doc(staffAccessId).get();
      if (!doc.exists) return res.status(404).json({ error: 'Not found' });
      const data = doc.data() as { accessPersonId?: string; scheduleId?: string };
      if (data.accessPersonId) {
        const { deactivateStaffAccess } = await import('../server-lib/remotelock.js');
        await deactivateStaffAccess(data.accessPersonId, data.scheduleId);
      }
      await db.collection(COLLECTIONS.STAFF_ACCESSES).doc(staffAccessId).update({
        status: 'DELETED', updatedAt: new Date().toISOString(),
      });
      return res.status(200).json({ message: 'Deleted' });
    }

    return res.status(400).json({ error: `Unknown action: ${action}` });
  } catch (error) {
    console.error('Admin API error:', error);
    const msg = error instanceof Error ? error.message : String(error);
    return res.status(500).json({ error: `Server error: ${msg}` });
  }
}
