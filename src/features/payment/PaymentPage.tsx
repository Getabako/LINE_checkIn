import React from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { format } from 'date-fns';
import { ja } from 'date-fns/locale';
import { FiCheckCircle, FiCreditCard, FiShield, FiTag, FiX, FiMapPin, FiCalendar, FiClock, FiKey, FiLock, FiXCircle, FiAlertTriangle, FiFileText, FiArrowRight, FiRepeat } from 'react-icons/fi';
import { FaApple } from 'react-icons/fa';
import { FlowSteps } from '../../components/common/FlowSteps';
import { FACILITY_ILLUST, ILLUST } from '../../lib/illust';
import { Header } from '../../components/common/Header';
import { Button } from '../../components/common/Button';
import { useCheckinStore } from '../../stores/checkinStore';
import { LOCATION_FACILITIES, getLocationName } from '../../lib/locations';
import { calculateEndTime, calcMemberDiscount, getEffectiveDiscount } from '../../lib/price';
import { api, couponApi, membershipApi } from '../../lib/api';

export const PaymentPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [isLoading, setIsLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // 月額会員で、この施設が月額に含まれている（請求書払いではなく、追加の支払いなし）
  const [monthlyFree, setMonthlyFree] = React.useState(false);
  const cancelled = searchParams.get('cancelled') === 'true';

  // クーポン状態
  const [couponInput, setCouponInput] = React.useState('');
  const [couponLoading, setCouponLoading] = React.useState(false);
  const [couponMessage, setCouponMessage] = React.useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const {
    location, facilityType, date, startTime, duration, totalPrice,
    couponCode, couponDiscount, memberDiscount, memberTypeName, isInvoicePayment,
    multiDateMode, dates, recurringType,
    setCoupon, setMemberDiscount,
  } = useCheckinStore();

  React.useEffect(() => {
    if (!location || !facilityType || !date || !startTime || !totalPrice) {
      navigate('/');
    }
  }, [location, facilityType, date, startTime, totalPrice, navigate]);

  // 会員割引の自動適用（施設別の割引設定を考慮）
  React.useEffect(() => {
    if (!location || !facilityType || !duration || !totalPrice) return;
    const dayCount = multiDateMode && dates.length > 0 ? dates.length : 1;
    const dayBase = Math.floor(totalPrice / dayCount);

    membershipApi.get().then((res) => {
      const mt = res.membership?.memberType;
      if (!mt) return;
      const perDay = calcMemberDiscount(mt, facilityType, dayBase, duration);
      const isFree = getEffectiveDiscount(mt, facilityType).type === 'FREE';
      const totalDiscount = perDay * dayCount;
      if (totalDiscount > 0) setMemberDiscount(totalDiscount, mt.name, isFree);
      setMonthlyFree(isFree && Number(mt.monthlyFee) > 0);
    }).catch(() => {
      // 会員情報取得失敗は無視
    });
  }, [location, facilityType, duration, totalPrice, multiDateMode, dates.length, setMemberDiscount]);

  const facility = location ? LOCATION_FACILITIES[location]?.find((f) => f.id === facilityType) : null;
  const locationName = location ? getLocationName(location) : '';

  // 最終支払額
  const finalPrice = Math.max(0, totalPrice - couponDiscount - memberDiscount);

  const handleApplyCoupon = async () => {
    if (!couponInput.trim() || !location) return;

    setCouponLoading(true);
    setCouponMessage(null);

    try {
      const result = await couponApi.validate({
        code: couponInput.trim(),
        location,
        totalPrice: totalPrice - memberDiscount,
      });

      if (result.valid && result.discount) {
        setCoupon(couponInput.trim().toUpperCase(), result.discount);
        setCouponMessage({ type: 'success', text: result.message });
      } else {
        setCouponMessage({ type: 'error', text: result.message });
      }
    } catch {
      setCouponMessage({ type: 'error', text: 'クーポンの検証に失敗しました' });
    } finally {
      setCouponLoading(false);
    }
  };

  const handleRemoveCoupon = () => {
    setCoupon(null, 0);
    setCouponInput('');
    setCouponMessage(null);
  };

  const handlePayment = async () => {
    if (!location || !facilityType || !date || !startTime) return;

    setIsLoading(true);
    setError(null);

    try {
      const isMulti = multiDateMode && dates.length > 0;
      // 決済/RemoteLockのスキップはサーバー側の環境変数のみで制御する
      const payload: Record<string, unknown> = {
        location,
        facilityType,
        date: format(date, 'yyyy-MM-dd'),
        startTime,
        duration,
        couponCode: couponCode || undefined,
      };

      if (isMulti) {
        if (recurringType) {
          payload.recurring = { type: recurringType, count: dates.length };
        } else {
          payload.dates = dates.map((d) => format(d, 'yyyy-MM-dd'));
        }
      }

      const response = await api.post<{
        checkoutUrl?: string;
        checkinId: string;
        checkinIds?: string[];
        groupId?: string;
        mode: 'stripe' | 'skip';
      }>('/payments/create-checkout', payload);

      if (response.mode === 'skip') {
        const groupParam = response.groupId ? `&groupId=${response.groupId}` : '';
        navigate(`/complete?checkinId=${response.checkinId}${groupParam}`);
      } else if (response.checkoutUrl) {
        window.location.href = response.checkoutUrl;
      } else {
        setError('決済ページの作成に失敗しました');
        setIsLoading(false);
      }
    } catch (err) {
      console.error('Payment error:', err);
      const msg = err instanceof Error ? err.message : '';
      if (msg && (msg.includes('既に予約') || msg.includes('定員'))) {
        setError(msg);
      } else {
        setError('決済処理中にエラーが発生しました。もう一度お試しください。');
      }
      setIsLoading(false);
    }
  };

  if (!facility || !date || !startTime || !location) {
    return null;
  }

  // ご利用にあたって（短い言葉＋アイコン）
  const notes = [
    { Icon: FiKey, text: '支払い後に4桁の暗証番号が届く' },
    { Icon: FiClock, text: '番号は開始10分前〜終了まで有効' },
    { Icon: FiLock, text: '入口の電子ロックに番号を入力' },
    { Icon: FiXCircle, text: 'キャンセルは24時間前まで無料。以降は料金の100%' },
  ];

  return (
    <div className="min-h-screen bg-[#f2f7fc]">
      <Header
        title="内容の確認"
        subtitle={locationName ? `${locationName}｜${facility?.name || ''}` : undefined}
        showBack
      />

      <main className="px-4 pt-4 pb-48">
        <FlowSteps current={4} />

        {/* 予約内容（表示のみ） */}
        <section className="box overflow-hidden animate-fade-in-up">
          <div className="flex items-center gap-3 p-4 border-b border-[#e1eaf3]">
            <img src={FACILITY_ILLUST[facility.id]} alt="" className="w-20 h-20 rounded-2xl bg-white object-contain flex-shrink-0" />
            <div className="min-w-0">
              <p className="text-[1.15rem] font-extrabold text-ink leading-snug">{facility.name}</p>
              <p className="text-[0.86rem] text-ink-mute truncate">{facility.description}</p>
            </div>
          </div>
          <div className="px-4 py-2">
            <div className="info-row">
              <span className="info-icon"><FiMapPin className="w-5 h-5" /></span>
              <span className="font-bold text-ink">{locationName}</span>
            </div>
            <div className="info-row !items-start">
              <span className="info-icon"><FiCalendar className="w-5 h-5" /></span>
              <div className="pt-1.5">
                {multiDateMode && dates.length > 1 ? (
                  <>
                    <p className="font-bold text-ink">
                      {dates.length}日分
                      {recurringType && (
                        <span className="ml-2 inline-flex items-center gap-1 text-[0.84rem] text-primary-600">
                          <FiRepeat className="w-4 h-4" />{recurringType === 'WEEKLY' ? '毎週' : '隔週'}
                        </span>
                      )}
                    </p>
                    <div className="mt-1 grid grid-cols-2 gap-x-3 text-[0.9rem] text-ink-soft">
                      {dates.map((d, i) => (
                        <span key={i}>{format(d, 'M/d(E)', { locale: ja })}</span>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="font-bold text-ink">{format(date, 'yyyy年M月d日(E)', { locale: ja })}</p>
                )}
              </div>
            </div>
            <div className="info-row">
              <span className="info-icon"><FiClock className="w-5 h-5" /></span>
              <span className="font-bold text-ink">
                {startTime} 〜 {calculateEndTime(startTime, duration)}
                <span className="ml-1 text-[0.86rem] text-ink-mute">（{duration}時間）</span>
              </span>
            </div>
          </div>

          {/* 料金 */}
          <div className="px-4 py-3 bg-primary-50/70 space-y-1">
            <div className="flex justify-between text-[0.95rem]">
              <span className="text-ink-soft">利用料</span>
              <span className="font-bold text-ink">¥{totalPrice.toLocaleString()}</span>
            </div>
            {memberDiscount > 0 && (
              <div className="flex justify-between text-[0.95rem]">
                <span className="text-emerald-600 font-bold">{memberTypeName}割引</span>
                <span className="font-bold text-emerald-600">-¥{memberDiscount.toLocaleString()}</span>
              </div>
            )}
            {couponDiscount > 0 && (
              <div className="flex justify-between text-[0.95rem]">
                <span className="text-emerald-600 font-bold">クーポン</span>
                <span className="font-bold text-emerald-600">-¥{couponDiscount.toLocaleString()}</span>
              </div>
            )}
          </div>
        </section>

        {/* クーポン */}
        <section className="mt-6 animate-fade-in-up">
          <h2 className="sec-title">
            <span className="sec-num"><FiTag className="w-4 h-4" /></span>
            クーポン<span className="text-[0.8rem] font-bold text-ink-mute">（任意）</span>
          </h2>
          {couponCode ? (
            <div className="flex items-center gap-3 px-4 py-2 bg-emerald-50 rounded-2xl">
              <FiCheckCircle className="w-6 h-6 text-emerald-500 flex-shrink-0" />
              <span className="flex-1 font-extrabold text-emerald-700 tracking-widest">{couponCode}</span>
              <button onClick={handleRemoveCoupon} className="tap-round !w-11 !h-11" aria-label="クーポンを外す">
                <FiX className="w-5 h-5" />
              </button>
            </div>
          ) : (
            <div className="flex gap-2">
              <input
                type="text"
                value={couponInput}
                onChange={(e) => setCouponInput(e.target.value)}
                placeholder="コードを入力"
                className="field flex-1 min-w-0"
              />
              <button onClick={handleApplyCoupon} disabled={!couponInput.trim() || couponLoading} className="btn-blue flex-shrink-0 !px-5">
                {couponLoading ? '...' : '使う'}
              </button>
            </div>
          )}
          {couponMessage && (
            <p className={`mt-2 text-[0.88rem] font-bold ${couponMessage.type === 'success' ? 'text-emerald-600' : 'text-red-500'}`}>
              {couponMessage.text}
            </p>
          )}
        </section>

        {/* ご利用にあたって（表示のみ） */}
        <section className="mt-6 animate-fade-in-up">
          <h2 className="sec-title">
            <span className="sec-num"><FiAlertTriangle className="w-4 h-4" /></span>
            ご利用にあたって
          </h2>
          <ul className="box px-4 py-2">
            {notes.map(({ Icon, text }) => (
              <li key={text} className="info-row">
                <span className="flex-shrink-0 w-10 h-10 rounded-xl bg-sun-50 text-sun-600 flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                </span>
                <span className="text-[0.95rem] font-bold text-ink-soft leading-[1.7]">{text}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* お支払い方法（表示のみ） */}
        <section className="mt-6 animate-fade-in-up">
          <h2 className="sec-title">
            <span className="sec-num"><FiCreditCard className="w-4 h-4" /></span>
            お支払い方法
          </h2>
          {isInvoicePayment ? (
            <div className="box p-4 flex items-center gap-3">
              <span className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center flex-shrink-0">
                {monthlyFree ? <FiCheckCircle className="w-6 h-6" /> : <FiFileText className="w-6 h-6" />}
              </span>
              <div className="flex-1 min-w-0">
                <p className="font-extrabold text-ink">{monthlyFree ? '月額に含む（追加なし）' : '請求書払い（後日）'}</p>
                <p className="note">{memberTypeName ? `${memberTypeName} 会員区分` : '定期利用会員'}</p>
              </div>
            </div>
          ) : (
            <div className="box p-4">
              <div className="flex items-center gap-3">
                <img src={ILLUST.pay} alt="" className="w-20 h-20 object-contain flex-shrink-0" />
                <div className="flex-1 grid grid-cols-1 gap-1.5">
                  <span className="flex items-center gap-2 font-bold text-ink"><FiCreditCard className="w-5 h-5 text-primary-500" />クレジットカード</span>
                  <span className="flex items-center gap-2 font-bold text-ink"><FaApple className="w-5 h-5 text-ink" />Apple Pay</span>
                  <span className="flex items-center gap-2 font-bold text-ink"><span className="w-5 h-5 rounded-md bg-red-500 text-white text-[0.7rem] font-extrabold flex items-center justify-center">P</span>PayPay</span>
                </div>
              </div>
              <p className="mt-3 flex items-center gap-1.5 note">
                <FiShield className="w-4 h-4" />
                次の画面でえらべます
              </p>
            </div>
          )}
        </section>

        {cancelled && (
          <div className="mt-6 px-4 py-3 bg-sun-50 rounded-2xl flex items-center gap-3">
            <FiAlertTriangle className="w-6 h-6 text-sun-600 flex-shrink-0" />
            <p className="text-sun-700 font-bold text-[0.95rem]">決済がキャンセルされました。もう一度お試しください</p>
          </div>
        )}

        {error && (
          <div className="mt-4 px-4 py-3 bg-red-50 rounded-2xl flex items-center gap-3">
            <FiAlertTriangle className="w-6 h-6 text-red-500 flex-shrink-0" />
            <p className="text-red-700 font-bold text-[0.95rem]">{error}</p>
          </div>
        )}
      </main>

      {/* 固定フッター */}
      <div className="footer-bar">
        <div className="flex items-baseline justify-between mb-2 px-1">
          <span className="text-ink-soft font-bold text-[0.9rem]">{isInvoicePayment ? '今回のお支払い' : 'お支払い'}</span>
          <span className="text-[1.6rem] font-extrabold text-primary-600 leading-none">
            {isInvoicePayment ? (monthlyFree ? '¥0' : '請求書払い') : `¥${finalPrice.toLocaleString()}`}
          </span>
        </div>
        <Button fullWidth loading={isLoading} onClick={handlePayment}>
          {isInvoicePayment ? '予約を確定' : '支払いへ'}
          {!isLoading && <FiArrowRight className="w-5 h-5" />}
        </Button>
      </div>
    </div>
  );
};
