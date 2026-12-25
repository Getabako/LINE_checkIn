import React from 'react';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import { ja } from 'date-fns/locale';
import { FiClock, FiMapPin, FiTrash2, FiPlus, FiCopy, FiAlertCircle, FiAward, FiFileText, FiLoader, FiCreditCard, FiXCircle, FiCheck, FiCheckCircle, FiKey, FiDownload, FiMail, FiUser } from 'react-icons/fi';
import { FACILITY_ILLUST, ILLUST } from '../../lib/illust';
import { ContactSection } from '../../components/common/ContactSection';
import { Header } from '../../components/common/Header';
import { Button } from '../../components/common/Button';
import { Loading } from '../../components/common/Loading';
import { checkinApi, Checkin, MemberType, UserMembership, membershipApi } from '../../lib/api';
import { getLocationName, LOCATION_FACILITIES } from '../../lib/locations';
import { calculateEndTime } from '../../lib/price';
import { quoteCancel } from '../../lib/cancelPolicy';
import clsx from 'clsx';

const fmtDiscount = (type: string | undefined, value: number | undefined): string => {
  const t = type || 'NONE';
  if (t === 'NONE') return '割引なし';
  if (t === 'FREE') return '無料';
  if (t === 'PERCENTAGE') return `${value || 0}%OFF`;
  if (t === 'FIXED_PER_HOUR') return `¥${(value || 0).toLocaleString()}/h OFF`;
  return '';
};

const formatMemberDiscount = (mt: MemberType): string => {
  // 新スキーマ: 体育館/ジム別
  if (mt.gymDiscountType || mt.trainingDiscountType || mt.monthlyCoversTraining) {
    const gym = fmtDiscount(mt.gymDiscountType, mt.gymDiscountValue);
    const tr = mt.monthlyCoversTraining
      ? '月額契約中無料'
      : fmtDiscount(mt.trainingDiscountType, mt.trainingDiscountValue);
    if (mt.sharedDiscountType) return `体育館: ${gym} / 相席: ${fmtDiscount(mt.sharedDiscountType, mt.sharedDiscountValue)}`;
    if (gym === tr) return `体育館・ジム: ${gym}`;
    return `体育館: ${gym} / ジム: ${tr}`;
  }
  // 後方互換
  const t = mt.discountType || (mt.discounts ? 'FIXED_PER_HOUR' : 'NONE');
  return fmtDiscount(t, mt.discountValue);
};

// 状態の表示（押せないので色つきの丸い形にしない。アイコン＋色文字）
const STATUS_LABELS: Record<string, { label: string; color: string; Icon: React.ComponentType<{ className?: string }> }> = {
  PENDING: { label: '決済待ち', color: 'text-amber-600', Icon: FiClock },
  PAID: { label: '予約確定', color: 'text-emerald-600', Icon: FiCheckCircle },
  USED: { label: '利用済み', color: 'text-ink-mute', Icon: FiCheck },
  EXPIRED: { label: '期限切れ', color: 'text-ink-mute', Icon: FiClock },
  CANCELLED: { label: 'キャンセル済', color: 'text-red-500', Icon: FiXCircle },
};

export const ReservationsPage: React.FC = () => {
  const navigate = useNavigate();
  const [checkins, setCheckins] = React.useState<Checkin[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [cancellingId, setCancellingId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const [receiptTarget, setReceiptTarget] = React.useState<Checkin | null>(null);
  const [recipientInput, setRecipientInput] = React.useState('');
  const [receiptLoadingId, setReceiptLoadingId] = React.useState<string | null>(null);
  const [emailInput, setEmailInput] = React.useState('');
  const [emailSending, setEmailSending] = React.useState(false);
  const [emailMsg, setEmailMsg] = React.useState('');
  const [membership, setMembership] = React.useState<(UserMembership & { memberType: MemberType | null }) | null>(null);
  const [withdrawing, setWithdrawing] = React.useState(false);
  const [plans, setPlans] = React.useState<MemberType[]>([]);
  const [joiningId, setJoiningId] = React.useState<string | null>(null);
  const [openingPortal, setOpeningPortal] = React.useState(false);
  // 月額会員のカード決済から戻ってきたときの結果
  const [membershipNotice] = React.useState(() => new URLSearchParams(window.location.search).get('membership'));

  const reloadMembership = React.useCallback(() => {
    membershipApi.get()
      .then((res) => { setMembership(res.membership); setPlans(res.plans || []); })
      .catch(() => setMembership(null));
  }, []);

  // 月額プランに申し込む（カード決済の画面へ）
  const handleJoin = async (plan: MemberType) => {
    if (!confirm(`${plan.name}に申し込みます。\n月額 ¥${(plan.monthlyFee || 0).toLocaleString()}（税込）を、今日と、毎月の同じ日に、登録するカードで自動決済します。\n解約はこの画面からいつでもできます。\n\nカードの登録に進みますか？`)) return;
    setJoiningId(plan.id);
    try {
      const { checkoutUrl } = await membershipApi.subscribe(plan.id);
      window.location.href = checkoutUrl;
    } catch (err) {
      alert(err instanceof Error ? err.message : '申し込みに失敗しました');
      setJoiningId(null);
    }
  };

  const handleOpenPortal = async () => {
    setOpeningPortal(true);
    try {
      const { url } = await membershipApi.portal();
      window.location.href = url;
    } catch {
      alert('カードの変更ページを開けませんでした');
      setOpeningPortal(false);
    }
  };

  React.useEffect(() => {
    reloadMembership();
  }, [reloadMembership]);

  const handleWithdraw = async () => {
    const isSubscription = !!membership?.stripeSubscriptionId;
    const message = isSubscription
      ? `月額会員を解約します。よろしいですか？\n${membership?.currentPeriodEnd || '次回更新日'} までは会員のままご利用いただけます。それ以降の請求はありません。`
      : '現在の会員区分を退会します。よろしいですか？\n（割引が適用されなくなります。再登録は施設へお問い合わせください）';
    if (!confirm(message)) return;
    setWithdrawing(true);
    try {
      const result = await membershipApi.withdraw();
      reloadMembership();
      alert(isSubscription ? `解約の手続きが完了しました。${result.endsOn || '次回更新日'} まではご利用いただけます` : '退会手続きが完了しました');
    } catch {
      alert('退会手続きに失敗しました');
    } finally {
      setWithdrawing(false);
    }
  };

  const fetchCheckins = React.useCallback(async () => {
    try {
      const data = await checkinApi.getAll();
      setCheckins(data);
    } catch {
      setError('予約情報の取得に失敗しました');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    fetchCheckins();
  }, [fetchCheckins]);

  // キャンセル料の決まり（lib/cancelPolicy）: 利用開始の 24 時間前までは無料、過ぎると利用料の 100%
  const feeConfirmText = (fee: number) =>
    `利用開始の24時間前を過ぎているため、キャンセル料 ¥${fee.toLocaleString()}（利用料の100%）がかかります。\nこの予約をキャンセルしますか？`;

  const handleCancel = async (checkin: Checkin) => {
    const quote = quoteCancel(checkin);
    const withFee = quote.fee > 0;
    if (
      !confirm(
        withFee
          ? feeConfirmText(quote.fee)
          : 'この予約をキャンセルしますか？\nお支払い済みの料金は全額、自動で返金されます。'
      )
    )
      return;

    setCancellingId(checkin.id);
    setError(null);
    try {
      let result;
      try {
        result = await checkinApi.cancel(checkin.id, withFee);
      } catch (err) {
        // 確認しているあいだに無料の期限を過ぎたとき: サーバーが返した金額でもう一度確認する
        const e = err as { code?: string; data?: { cancelFee?: number } };
        if (e.code !== 'CANCEL_FEE_REQUIRED') throw err;
        if (!confirm(feeConfirmText(e.data?.cancelFee ?? 0))) return;
        result = await checkinApi.cancel(checkin.id, true);
      }
      await fetchCheckins();
      if (result?.cancelFee) {
        alert(`キャンセルしました。キャンセル料は ¥${result.cancelFee.toLocaleString()} です。`);
      } else if (result?.refunded) {
        alert(`キャンセルしました。¥${(result.refundAmount ?? 0).toLocaleString()} を返金しました。\n（カード会社・PayPayへの反映まで数日かかる場合があります）`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'キャンセルに失敗しました';
      setError(msg);
    } finally {
      setCancellingId(null);
    }
  };

  const handleCopyPin = (pin: string, id: string) => {
    navigator.clipboard.writeText(pin).then(() => {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    });
  };

  // キャンセル可否: 利用開始時刻の前まで（サーバー側の判定と一致させる）
  const canCancel = (checkin: Checkin): boolean => quoteCancel(checkin).canCancel;

  // 予約カードに出す、キャンセル料の一言（無料の期限／いまはキャンセル料がかかる／いただいたキャンセル料）
  const cancelNote = (checkin: Checkin): { text: string; warn: boolean } | null => {
    if (checkin.status === 'CANCELLED') {
      return (checkin.cancelFee ?? 0) > 0
        ? { text: `キャンセル料 ¥${(checkin.cancelFee ?? 0).toLocaleString()}`, warn: true }
        : null;
    }
    const quote = quoteCancel(checkin);
    if (!quote.canCancel || checkin.status !== 'PAID' || !(checkin.totalPrice > 0)) return null;
    if (quote.free && quote.freeUntil) {
      // 期限は「この時刻より前」なので、表示は 1 分前（開始 13:00 なら前日 12:59 まで）
      const last = new Date(new Date(quote.freeUntil).getTime() - 60 * 1000);
      return { text: `${format(last, 'M月d日(E) HH:mm', { locale: ja })} までキャンセル無料`, warn: false };
    }
    return { text: 'いまキャンセルすると料金の100%がかかります', warn: true };
  };

  const openReceiptModal = (checkin: Checkin) => {
    setReceiptTarget(checkin);
    setRecipientInput('');
    setEmailInput('');
    setEmailMsg('');
  };

  const handleEmailReceipt = async () => {
    if (!receiptTarget) return;
    if (!emailInput.trim()) {
      setEmailMsg('メールアドレスを入力してください');
      return;
    }
    setEmailSending(true);
    setEmailMsg('');
    try {
      await checkinApi.emailReceipt(receiptTarget.id, emailInput, recipientInput);
      setEmailMsg('送信しました');
      setTimeout(() => {
        setReceiptTarget(null);
        setEmailMsg('');
      }, 1500);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'メール送信に失敗しました';
      setEmailMsg(msg);
    } finally {
      setEmailSending(false);
    }
  };

  const handleDownloadReceipt = async () => {
    if (!receiptTarget) return;
    const id = receiptTarget.id;
    setReceiptLoadingId(id);
    setError(null);
    try {
      const { pdf } = await checkinApi.getReceipt(id, recipientInput);
      const byteCharacters = atob(pdf);
      const byteNumbers = new Array(byteCharacters.length);
      for (let i = 0; i < byteCharacters.length; i++) {
        byteNumbers[i] = byteCharacters.charCodeAt(i);
      }
      const blob = new Blob([new Uint8Array(byteNumbers)], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `receipt_${id.substring(0, 8)}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setReceiptTarget(null);
      setRecipientInput('');
    } catch {
      setError('領収書の取得に失敗しました');
    } finally {
      setReceiptLoadingId(null);
    }
  };

  // 予約を「今後」と「過去」に分類
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const upcoming = checkins.filter((c) => {
    const d = new Date(c.date);
    return d >= now && c.status !== 'CANCELLED';
  }).sort((a, b) => a.date.localeCompare(b.date));

  const past = checkins.filter((c) => {
    const d = new Date(c.date);
    return d < now || c.status === 'CANCELLED';
  }).sort((a, b) => b.date.localeCompare(a.date));

  const getFacility = (checkin: Checkin) => {
    return LOCATION_FACILITIES[checkin.location]?.find((f) => f.id === checkin.facilityType);
  };

  const renderCheckinCard = (checkin: Checkin) => {
    const facility = getFacility(checkin);
    const statusInfo = STATUS_LABELS[checkin.status] || STATUS_LABELS.PENDING;
    const isPast = new Date(checkin.date) < now || checkin.status === 'CANCELLED';
    const d = new Date(checkin.date);
    const note = cancelNote(checkin);

    return (
      <div key={checkin.id} className={clsx('box overflow-hidden', isPast && 'opacity-70')}>
        <div className="flex items-stretch">
          {/* 日付（表示のみ） */}
          <div className={clsx('w-20 flex-shrink-0 flex flex-col items-center justify-center py-3', isPast ? 'bg-gray-50' : 'bg-primary-50')}>
            <span className={clsx('text-[0.78rem] font-bold', isPast ? 'text-ink-mute' : 'text-primary-600')}>{format(d, 'M月', { locale: ja })}</span>
            <span className={clsx('text-[1.9rem] font-extrabold leading-none', isPast ? 'text-ink-mute' : 'text-primary-600')}>{format(d, 'd')}</span>
            <span className={clsx('text-[0.78rem] font-bold', isPast ? 'text-ink-mute' : 'text-primary-600')}>{format(d, '(E)', { locale: ja })}</span>
          </div>
          <div className="flex-1 min-w-0 p-3">
            <div className="flex items-start justify-between gap-2">
              <p className="font-extrabold text-ink leading-snug">{facility?.name || checkin.facilityType}</p>
              <img
                src={FACILITY_ILLUST[checkin.facilityType] || FACILITY_ILLUST.GYM}
                alt=""
                className={clsx('w-11 h-11 object-contain flex-shrink-0 -mt-1', isPast && 'grayscale')}
              />
            </div>
            <p className="flex items-center gap-1.5 text-[0.88rem] text-ink-soft">
              <FiClock className="w-4 h-4 text-primary-400" />
              {checkin.startTime} 〜 {calculateEndTime(checkin.startTime, checkin.duration)}
            </p>
            <p className="flex items-center gap-1.5 text-[0.88rem] text-ink-soft">
              <FiMapPin className="w-4 h-4 text-primary-400" />
              <span className="truncate">{getLocationName(checkin.location)}</span>
            </p>
            <div className="mt-1 flex items-center justify-between">
              <span className={clsx('inline-flex items-center gap-1 text-[0.86rem] font-extrabold', statusInfo.color)}>
                <statusInfo.Icon className="w-4 h-4" />
                {statusInfo.label}
              </span>
              <span className="font-extrabold text-ink">¥{checkin.totalPrice.toLocaleString()}</span>
            </div>
          </div>
        </div>

        {/* 暗証番号 */}
        {checkin.pinCode && checkin.status === 'PAID' && !isPast && (
          <div className="mx-3 mb-3 px-3 py-2 rounded-2xl bg-primary-500 text-white flex items-center gap-3">
            <FiKey className="w-5 h-5 flex-shrink-0" />
            <span className="flex-1 text-[1.6rem] font-extrabold tracking-[0.3em]">{checkin.pinCode}</span>
            <button
              onClick={() => handleCopyPin(checkin.pinCode!, checkin.id)}
              className="btn btn-sm bg-white text-primary-700 shadow-[0_3px_0_0_#163b60] !px-3"
              aria-label="暗証番号をコピー"
            >
              {copiedId === checkin.id ? <FiCheck className="w-5 h-5" /> : <FiCopy className="w-5 h-5" />}
              {copiedId === checkin.id ? '済' : 'コピー'}
            </button>
          </div>
        )}

        {/* キャンセル料の案内 */}
        {note && (
          <p className={clsx('mx-3 mb-2 text-[0.86rem] leading-[1.7] flex items-center gap-1.5', note.warn ? 'text-red-500 font-bold' : 'text-ink-mute')}>
            {note.warn ? <FiAlertCircle className="w-4 h-4 flex-shrink-0" /> : <FiCheckCircle className="w-4 h-4 flex-shrink-0 text-emerald-500" />}
            {note.text}
          </p>
        )}

        {/* 操作 */}
        {(checkin.status === 'PAID' || canCancel(checkin)) && (
          <div className="grid grid-cols-2 gap-2 px-3 pb-3">
            {checkin.status === 'PAID' && (
              <button
                onClick={() => openReceiptModal(checkin)}
                disabled={receiptLoadingId === checkin.id}
                className="btn-white btn-sm"
              >
                {receiptLoadingId === checkin.id ? <FiLoader className="w-4 h-4 animate-spin" /> : <FiFileText className="w-4 h-4" />}
                領収書
              </button>
            )}
            {canCancel(checkin) && (
              <button
                onClick={() => handleCancel(checkin)}
                disabled={cancellingId === checkin.id}
                className="btn-red btn-sm"
              >
                <FiTrash2 className="w-4 h-4" />
                {cancellingId === checkin.id ? '処理中' : 'キャンセル'}
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#f2f7fc]">
      <Header title="マイ予約" showBack />

      <main className="px-4 pt-4 pb-32">
        {/* 会員区分 */}
        <section className="mb-8">
          {membership?.memberType ? (
            <div className="p-4 rounded-3xl bg-primary-500 text-white">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 bg-white/20 rounded-2xl flex items-center justify-center flex-shrink-0">
                  <FiAward className="w-6 h-6" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[1.1rem] font-extrabold truncate">{membership.memberType.name}</p>
                  <p className="text-[0.86rem] font-bold text-primary-100">{formatMemberDiscount(membership.memberType)}</p>
                </div>
              </div>
              {membership.memberType.description && (
                <p className="text-[0.86rem] text-primary-100 mt-2 truncate">{membership.memberType.description}</p>
              )}
              {membership.stripeSubscriptionId ? (
                <div className="mt-3 text-[0.92rem] leading-[1.8]">
                  <p>月額 ¥{(membership.memberType.monthlyFee || 0).toLocaleString()}（税込・毎月カード払い）</p>
                  <p>
                    {membership.cancelAtPeriodEnd
                      ? `解約済み。${membership.currentPeriodEnd || ''} まで利用できます`
                      : `次回更新日: ${membership.currentPeriodEnd || '-'}`}
                  </p>
                  {membership.paymentFailedAt && !membership.cancelAtPeriodEnd && (
                    <p className="mt-1 font-extrabold text-sun-200">更新の決済ができませんでした。カードをご確認ください</p>
                  )}
                </div>
              ) : membership.memberType.monthlyFee ? (
                <p className="text-[0.86rem] text-primary-100 mt-2">月額¥{membership.memberType.monthlyFee.toLocaleString()}（別途請求）</p>
              ) : null}
              {(membership.startDate || membership.endDate) && (
                <p className="text-[0.86rem] text-primary-100 mt-1">
                  期間: {membership.startDate || '指定なし'} 〜 {membership.endDate || '指定なし'}
                </p>
              )}
              {membership.stripeSubscriptionId ? (
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button
                    onClick={handleOpenPortal}
                    disabled={openingPortal}
                    className="btn btn-sm bg-white text-primary-700 shadow-[0_3px_0_0_#163b60] disabled:opacity-50"
                  >
                    <FiCreditCard className="w-4 h-4" />
                    {openingPortal ? '開いています' : 'カード変更'}
                  </button>
                  {!membership.cancelAtPeriodEnd && (
                    <button
                      onClick={handleWithdraw}
                      disabled={withdrawing}
                      className="btn btn-sm bg-primary-700 text-white shadow-[0_3px_0_0_#0f2a45] disabled:opacity-50"
                    >
                      <FiXCircle className="w-4 h-4" />
                      {withdrawing ? '手続き中' : '解約'}
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <button
                    onClick={handleWithdraw}
                    disabled={withdrawing}
                    className="mt-3 w-full btn btn-sm bg-primary-700 text-white shadow-[0_3px_0_0_#0f2a45] disabled:opacity-50"
                  >
                    {withdrawing ? '手続き中' : '会員区分を退会'}
                  </button>
                  <p className="text-[0.82rem] text-primary-100 mt-2 text-center">更新・変更は施設・LINEへ</p>
                </>
              )}
            </div>
          ) : (
            <div className="px-4 py-3 rounded-2xl bg-white border border-[#e1eaf3] flex items-center gap-3">
              <span className="info-icon"><FiUser className="w-5 h-5" /></span>
              <div>
                <p className="font-extrabold text-ink">一般会員（通常料金）</p>
                <p className="note">割引は施設・LINEへ相談</p>
              </div>
            </div>
          )}

          {membershipNotice === 'started' && (
            <p className="mt-3 px-4 py-3 rounded-2xl bg-emerald-50 text-emerald-800 text-[0.92rem] font-bold leading-[1.8]">
              月額会員のお申し込みが完了しました。表示が変わらないときは、少し待って開き直してください。
            </p>
          )}
          {membershipNotice === 'cancelled' && (
            <p className="mt-3 px-4 py-3 rounded-2xl bg-sun-50 text-sun-700 text-[0.92rem] font-bold leading-[1.8]">
              カードの登録が終わっていないため、申し込みはまだ完了していません。
            </p>
          )}

          {/* アプリから申し込める月額プラン（カードで毎月自動決済） */}
          {!membership?.stripeSubscriptionId && plans.map((plan) => (
            <div key={plan.id} className="mt-3 box p-4">
              <div className="flex items-center gap-3">
                <span className="w-12 h-12 rounded-2xl bg-sun-50 text-sun-600 flex items-center justify-center flex-shrink-0">
                  <FiAward className="w-6 h-6" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-extrabold text-ink">{plan.name}</p>
                  <p className="font-extrabold text-primary-600">
                    ¥{(plan.monthlyFee || 0).toLocaleString()}
                    <span className="text-[0.8rem] font-bold text-ink-mute">/月（税込）</span>
                  </p>
                </div>
              </div>
              {plan.description && <p className="text-[0.92rem] text-ink-soft mt-2 leading-[1.8]">{plan.description}</p>}
              <p className="note mt-1">申込日と毎月の同じ日にカードで自動決済・いつでも解約できます</p>
              <button onClick={() => handleJoin(plan)} disabled={joiningId !== null} className="mt-3 w-full btn-sun">
                <FiCreditCard className="w-5 h-5" />
                {joiningId === plan.id ? '開いています' : '申し込む'}
              </button>
            </div>
          ))}
        </section>

        {error && (
          <div className="mb-4 px-4 py-3 bg-red-50 rounded-2xl flex items-center gap-3">
            <FiAlertCircle className="w-6 h-6 text-red-500 flex-shrink-0" />
            <p className="text-[0.92rem] font-bold text-red-700">{error}</p>
          </div>
        )}

        {loading ? (
          <Loading />
        ) : checkins.length === 0 ? (
          <div className="text-center py-6">
            <img src={ILLUST.empty} alt="" className="w-48 h-48 mx-auto object-contain mix-blend-multiply" />
            <p className="text-[1.1rem] font-extrabold text-ink">予約はまだありません</p>
          </div>
        ) : (
          <>
            {upcoming.length > 0 && (
              <section className="mb-8">
                <h3 className="sec-title">
                  <span className="sec-num">{upcoming.length}</span>
                  これからの予約
                </h3>
                <div className="space-y-3">{upcoming.map(renderCheckinCard)}</div>
              </section>
            )}
            {past.length > 0 && (
              <section>
                <h3 className="sec-title !text-ink-mute">
                  <span className="sec-num !bg-gray-100 !text-ink-mute">{past.length}</span>
                  これまでの予約
                </h3>
                <div className="space-y-3">{past.map(renderCheckinCard)}</div>
              </section>
            )}
          </>
        )}
        <div className="mt-8">
          <ContactSection />
        </div>
      </main>

      {/* 新規予約ボタン */}
      <div className="footer-bar">
        <Button fullWidth onClick={() => navigate('/')}>
          <FiPlus className="w-5 h-5" />
          新しく予約
        </Button>
      </div>

      {/* 領収書 宛名編集モーダル */}
      {receiptTarget && (
        <div
          className="fixed inset-0 z-[60] bg-black/40 flex items-end sm:items-center justify-center p-3"
          onClick={() => (receiptLoadingId ? null : setReceiptTarget(null))}
        >
          <div className="bg-white rounded-3xl p-5 w-full max-w-sm shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="sec-title">
              <span className="sec-num"><FiFileText className="w-4 h-4" /></span>
              領収書
            </h3>
            <label className="block text-[0.9rem] font-bold text-ink-soft mb-1.5">宛名</label>
            <input
              type="text"
              value={recipientInput}
              onChange={(e) => setRecipientInput(e.target.value)}
              placeholder="例: 株式会社○○"
              className="field"
              autoFocus
            />
            <p className="note mt-1.5 mb-4">空欄ならご登録のお名前。「様」は自動で付きます</p>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" fullWidth onClick={() => setReceiptTarget(null)} disabled={!!receiptLoadingId || emailSending}>
                閉じる
              </Button>
              <Button fullWidth onClick={handleDownloadReceipt} disabled={!!receiptLoadingId || emailSending}>
                <FiDownload className="w-5 h-5" />
                {receiptLoadingId ? '作成中' : '保存'}
              </Button>
            </div>
            <div className="mt-5 pt-4 border-t border-[#e1eaf3]">
              <label className="block text-[0.9rem] font-bold text-ink-soft mb-1.5">メールで送る</label>
              <input
                type="email"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="メールアドレス"
                className="field mb-3"
              />
              <Button variant="secondary" fullWidth onClick={handleEmailReceipt} disabled={emailSending || !!receiptLoadingId}>
                <FiMail className="w-5 h-5" />
                {emailSending ? '送信中' : '送る'}
              </Button>
              {emailMsg && (
                <p className={clsx('text-[0.88rem] font-bold mt-2 text-center', emailMsg === '送信しました' ? 'text-green-600' : 'text-red-500')}>
                  {emailMsg}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
