// 予約・キャンセル完了時のLINEプッシュ通知ユーティリティ
// 通知文は Firestore settings/notificationTemplates で管理者が編集可能。
// LINE未設定時や失敗時は決済フローを止めないよう、例外は内部で握りつぶす。
import { getDb, COLLECTIONS } from './db.js';
import { isLineConfigured, sendTextMessage } from './line.js';
import { getAllAdminUserIds } from './auth.js';

const SETTINGS_COLLECTION = 'settings';
const TEMPLATES_DOC = 'notificationTemplates';

const LOCATION_NAMES: Record<string, string> = {
  ASP: 'みんなの体育館 ASP',
  YABASE: 'みんなの体育館 やばせ',
};
const FACILITY_NAMES: Record<string, string> = {
  GYM: '体育館',
  TRAINING_PRIVATE: 'トレーニングルーム（貸切）',
  TRAINING_SHARED: 'トレーニングルーム（相席）',
};

// 予約完了メッセージの最後に付ける連絡先（管理画面で文面を変えていても必ず付く。画面側は src/lib/contact.ts）
const CONTACT_LINES =
  '\n\n【困ったとき】\n' +
  'このトークにメッセージを送ってください。\n\n' +
  '扉が開かないなど急ぎのときだけ、お電話ください。\n' +
  '平日 9:00〜17:00：018-838-6943\n' +
  '夜間・早朝・土日祝：050-1784-0792';

export interface NotificationTemplates {
  bookingComplete: string;
  bookingCancelled: string;
  eventComplete: string;
  enabled: boolean;
}

export const DEFAULT_TEMPLATES: NotificationTemplates = {
  enabled: true,
  bookingComplete:
    'ご予約ありがとうございます。\n\n' +
    '【ご予約内容】\n' +
    '施設：{location} {facility}\n' +
    '日時：{date} {time}\n' +
    '料金：¥{price}\n' +
    '解錠コード：{pin}\n\n' +
    'ご利用当日は上記コードで解錠してください。',
  bookingCancelled:
    'ご予約をキャンセルしました。\n\n' +
    '【キャンセル内容】\n' +
    '施設：{location} {facility}\n' +
    '日時：{date} {time}\n\n' +
    'またのご利用をお待ちしております。',
  eventComplete:
    'イベントのお申し込みが完了しました。\n\n' +
    '【お申し込み内容】\n' +
    'イベント：{title}\n' +
    '日時：{date} {time}\n\n' +
    'ご参加をお待ちしております。',
};

// テンプレート取得（デフォルトとマージ）
export async function getNotificationTemplates(): Promise<NotificationTemplates> {
  try {
    const db = getDb();
    const doc = await db.collection(SETTINGS_COLLECTION).doc(TEMPLATES_DOC).get();
    if (!doc.exists) return DEFAULT_TEMPLATES;
    const data = doc.data() || {};
    return { ...DEFAULT_TEMPLATES, ...data } as NotificationTemplates;
  } catch (e) {
    console.error('getNotificationTemplates error:', e);
    return DEFAULT_TEMPLATES;
  }
}

// テンプレート保存（管理者）
export async function saveNotificationTemplates(
  patch: Partial<NotificationTemplates>
): Promise<NotificationTemplates> {
  const db = getDb();
  const merged = { ...(await getNotificationTemplates()), ...patch };
  await db
    .collection(SETTINGS_COLLECTION)
    .doc(TEMPLATES_DOC)
    .set({ ...merged, updatedAt: new Date().toISOString() }, { merge: true });
  return merged;
}

// {key} 形式のプレースホルダを置換
function render(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_m, key) =>
    vars[key] !== undefined && vars[key] !== null ? String(vars[key]) : ''
  );
}

// userId（Firestore users ドキュメントID）から lineUserId を解決
async function resolveLineUserId(userId?: string | null): Promise<string | null> {
  if (!userId) return null;
  try {
    const db = getDb();
    const snap = await db.collection(COLLECTIONS.USERS).doc(userId).get();
    if (!snap.exists) return null;
    const lineUserId = snap.data()?.lineUserId;
    return typeof lineUserId === 'string' && lineUserId ? lineUserId : null;
  } catch {
    return null;
  }
}

function formatTime(startTime?: string, duration?: number): string {
  if (!startTime) return '';
  const [h, m] = startTime.split(':').map((v) => Number(v));
  const total = h * 60 + (m || 0) + Math.round((duration || 0) * 60);
  const eh = Math.floor(total / 60);
  const em = total % 60;
  return `${startTime}〜${String(eh).padStart(2, '0')}:${String(em).padStart(2, '0')}`;
}

// 予約完了通知（冪等：notified フラグが立っていれば送らない）
export async function notifyBookingComplete(checkinId: string): Promise<void> {
  if (!isLineConfigured()) return;
  try {
    const db = getDb();
    const ref = db.collection(COLLECTIONS.CHECKINS).doc(checkinId);
    const snap = await ref.get();
    if (!snap.exists) return;
    const c = snap.data()!;
    if (c.notified) return;

    const templates = await getNotificationTemplates();
    if (!templates.enabled) {
      await ref.update({ notified: true });
      return;
    }
    const lineUserId = await resolveLineUserId(c.userId);
    if (!lineUserId) {
      await ref.update({ notified: true });
      return;
    }
    const text = render(templates.bookingComplete, {
      location: LOCATION_NAMES[c.location] || c.location || '',
      facility: FACILITY_NAMES[c.facilityType] || c.facilityType || '',
      date: c.date || '',
      time: formatTime(c.startTime, c.duration),
      price: (c.totalPrice || 0).toLocaleString(),
      pin: c.pinCode || '',
    });
    // 複数日のまとめ予約は日によって番号が変わることがあるので、全部の日の番号を後ろに足す
    let datesLine = '';
    if (c.groupId) {
      const group = await db.collection(COLLECTIONS.CHECKINS).where('groupId', '==', c.groupId).get();
      const days = group.docs
        .map((d) => d.data())
        .filter((d) => d.status === 'PAID')
        .sort((a, b) => String(a.date).localeCompare(String(b.date)));
      if (days.length > 1) {
        datesLine =
          '\n\n【日ごとの解錠コード】\n' +
          days.map((d) => `${d.date} ${formatTime(d.startTime, d.duration)}　${d.pinCode || ''}`).join('\n');
      }
    }
    await sendTextMessage(lineUserId, text + datesLine + CONTACT_LINES);
    await ref.update({ notified: true });
  } catch (e) {
    console.error('notifyBookingComplete error:', e);
  }
}

// キャンセル完了通知
export async function notifyBookingCancelled(checkinData: {
  userId?: string | null;
  location?: string;
  facilityType?: string;
  date?: string;
  startTime?: string;
  duration?: number;
}, money: { cancelFee?: number; refundAmount?: number } = {}): Promise<void> {
  if (!isLineConfigured()) return;
  try {
    const templates = await getNotificationTemplates();
    if (!templates.enabled) return;
    const lineUserId = await resolveLineUserId(checkinData.userId);
    if (!lineUserId) return;
    // キャンセル料・返金額は、管理画面で文面を変えていても必ず伝わるよう、文面の後ろに足す
    const fee = Number(money.cancelFee) || 0;
    const refunded = Number(money.refundAmount) || 0;
    const moneyLine =
      fee > 0
        ? `\n\nキャンセル料: ${fee.toLocaleString()}円（利用開始の24時間前を過ぎたため、利用料の100%）`
        : refunded > 0
          ? `\n\n返金額: ${refunded.toLocaleString()}円（カード会社・PayPayへの反映まで数日かかる場合があります）`
          : '';
    const text = render(templates.bookingCancelled, {
      location: LOCATION_NAMES[checkinData.location || ''] || checkinData.location || '',
      facility: FACILITY_NAMES[checkinData.facilityType || ''] || checkinData.facilityType || '',
      date: checkinData.date || '',
      time: formatTime(checkinData.startTime, checkinData.duration),
    });
    await sendTextMessage(lineUserId, text + moneyLine);
  } catch (e) {
    console.error('notifyBookingCancelled error:', e);
  }
}

// イベント予約完了通知
export async function notifyEventComplete(
  lineUserId: string | null | undefined,
  vars: { title?: string; date?: string; time?: string }
): Promise<void> {
  if (!isLineConfigured() || !lineUserId) return;
  try {
    const templates = await getNotificationTemplates();
    if (!templates.enabled) return;
    const text = render(templates.eventComplete, {
      title: vars.title || '',
      date: vars.date || '',
      time: vars.time || '',
    });
    await sendTextMessage(lineUserId, text);
  } catch (e) {
    console.error('notifyEventComplete error:', e);
  }
}

// RemoteLock 登録失敗の管理者通知（ADMIN_LINE_USER_IDS 宛）。
// 予約フローは止めない（失敗時は代替PINで成立するため、管理者が手動登録できるよう即時に知らせる）。
export async function notifyAdminRemoteLockFailure(params: {
  checkinId?: string;
  location?: string;
  facilityType?: string;
  date?: string;
  startTime?: string;
  duration?: number;
  pinCode?: string;
  error?: unknown;
  source?: string;
}): Promise<void> {
  try {
    const ids = await getAllAdminUserIds();
    if (!isLineConfigured() || ids.length === 0) return;
    const errMsg = params.error instanceof Error ? params.error.message : String(params.error ?? '');
    const text =
      '【要対応】スマートロックへのPIN登録に失敗しました。\n' +
      '予約は成立していますが、この解錠コードでは扉が開きません。RemoteLockで手動登録してください。\n\n' +
      `施設：${LOCATION_NAMES[params.location || ''] || params.location || '-'} ${FACILITY_NAMES[params.facilityType || ''] || params.facilityType || ''}\n` +
      `日時：${params.date || '-'} ${formatTime(params.startTime, params.duration) || ''}\n` +
      `解錠コード（代替）：${params.pinCode || '-'}\n` +
      `予約ID：${params.checkinId || '-'}\n` +
      `経路：${params.source || '-'}\n` +
      `エラー：${errMsg.slice(0, 200)}`;
    await Promise.all(ids.map((id) => sendTextMessage(id, text).catch((e) => console.error('admin notify failed:', e))));
  } catch (e) {
    console.error('notifyAdminRemoteLockFailure error:', e);
  }
}

// 管理者（ADMIN_LINE_USER_IDS と管理画面で追加した管理者）へ、短いお知らせを LINE で送る。失敗しても呼び出し元は止めない
export async function notifyAdminText(text: string): Promise<void> {
  try {
    const ids = await getAllAdminUserIds();
    if (!isLineConfigured() || ids.length === 0) return;
    await Promise.all(ids.map((id) => sendTextMessage(id, text).catch((e) => console.error('admin notify failed:', e))));
  } catch (e) {
    console.error('notifyAdminText error:', e);
  }
}
