import React from 'react';
import { useParams, useLocation, useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import { ja } from 'date-fns/locale';
import { FiCalendar, FiMapPin, FiUsers, FiClock, FiAlertTriangle, FiHome, FiCreditCard } from 'react-icons/fi';
import { ILLUST } from '../../lib/illust';
import { Header } from '../../components/common/Header';
import { Button } from '../../components/common/Button';
import { Loading } from '../../components/common/Loading';
import { eventApi, Event } from '../../lib/api';
import { getLocationName } from '../../lib/locations';
import { buildGoogleCalendarUrl } from '../../lib/gcal';

export const EventDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const passedEvent = (location.state as { event?: Event })?.event;

  const [event, setEvent] = React.useState<Event | null>(passedEvent || null);
  const [isLoading, setIsLoading] = React.useState(!passedEvent);
  const [registering, setRegistering] = React.useState(false);
  const [registered, setRegistered] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [canCancel, setCanCancel] = React.useState(false);
  const [cancelling, setCancelling] = React.useState(false);
  const [cancelError, setCancelError] = React.useState<string | null>(null);
  const [cancelled, setCancelled] = React.useState<string | null>(null);
  // 決済画面から戻ってきたときの結果（done = 決済完了 / cancelled = 決済をやめた）
  const paymentResult = new URLSearchParams(location.search).get('payment');

  React.useEffect(() => {
    // 一覧から来たときも読み直す（申込み済みかどうかと、最新の人数を出すため）
    eventApi.getAll()
      .then((events) => {
        const found = events.find((e) => e.id === id);
        setEvent(found || null);
        if (found?.registered) setRegistered(true);
        setCanCancel(!!found?.canCancel);
      })
      .catch(console.error)
      .finally(() => setIsLoading(false));
  }, [id]);

  const handleRegister = async () => {
    if (!id) return;
    setRegistering(true);
    setError(null);
    try {
      const result = await eventApi.register(id);
      if (result.checkoutUrl) {
        // 参加費の決済画面へ（決済が終わると、この画面に戻って申込み完了になる）
        window.location.href = result.checkoutUrl;
        return;
      }
      setRegistered(true);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : '申込みに失敗しました';
      setError(message);
    } finally {
      setRegistering(false);
    }
  };

  const handleCancel = async () => {
    if (!id) return;
    if (!window.confirm('このイベントの申込みをキャンセルしますか？')) return;
    setCancelling(true);
    setCancelError(null);
    try {
      const result = await eventApi.cancel(id);
      setRegistered(false);
      setCanCancel(false);
      setCancelled(
        result.refunded
          ? `申込みをキャンセルしました。¥${result.refundAmount.toLocaleString()} を返金しました（カード会社・PayPay への反映まで数日かかる場合があります）。`
          : '申込みをキャンセルしました。'
      );
      eventApi.getAll().then((list) => setEvent(list.find((x) => x.id === id) || null)).catch(console.error);
    } catch (err: unknown) {
      setCancelError(err instanceof Error ? err.message : 'キャンセルに失敗しました');
    } finally {
      setCancelling(false);
    }
  };

  if (isLoading) return <Loading fullScreen text="読み込み中..." />;
  if (!event) {
    return (
      <div className="min-h-screen bg-[#f2f7fc] flex items-center justify-center p-4">
        <div className="text-center">
          <img src={ILLUST.empty} alt="" className="w-40 h-40 mx-auto object-contain mix-blend-multiply" />
          <p className="text-ink-mute font-bold mb-4">イベントが見つかりません</p>
          <Button onClick={() => navigate('/events')}>一覧に戻る</Button>
        </div>
      </div>
    );
  }

  const isFull = event.capacity > 0 && event.currentCount >= event.capacity;

  const Msg: React.FC<{ tone: 'ok' | 'warn' | 'err'; children: React.ReactNode }> = ({ tone, children }) => (
    <div className={tone === 'ok' ? 'mb-4 px-4 py-3 bg-emerald-50 rounded-2xl' : tone === 'warn' ? 'mb-4 px-4 py-3 bg-sun-50 rounded-2xl' : 'mb-4 px-4 py-3 bg-red-50 rounded-2xl'}>
      <p className={tone === 'ok' ? 'text-emerald-800 text-[0.92rem] font-bold leading-[1.8]' : tone === 'warn' ? 'text-sun-700 text-[0.92rem] font-bold leading-[1.8]' : 'text-red-700 text-[0.92rem] font-bold leading-[1.8]'}>{children}</p>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f2f7fc]">
      <Header title="イベント" showBack />

      <main className="px-4 pt-4 pb-32">
        {registered ? (
          <div className="text-center pt-2 animate-fade-in-up">
            <img src={ILLUST.done} alt="" className="w-44 h-44 mx-auto object-contain mix-blend-multiply" />
            <h2 className="text-[1.5rem] font-extrabold text-ink mb-1">申込み完了</h2>
            <p className="text-ink-soft font-bold">
              {event.price > 0 ? `参加費 ¥${event.price.toLocaleString()} 支払いずみ` : '参加登録しました'}
            </p>
            <div className="mt-6 space-y-3">
              <Button
                fullWidth
                variant="secondary"
                onClick={() => {
                  const url = buildGoogleCalendarUrl({
                    title: event.title,
                    startJst: `${event.date}T${event.startTime}:00`,
                    endJst: `${event.date}T${event.endTime}:00`,
                    description: event.description || undefined,
                    location: getLocationName(event.location),
                  });
                  window.open(url, '_blank');
                }}
              >
                <FiCalendar className="w-5 h-5" />
                カレンダーに追加
              </Button>
              <Button fullWidth onClick={() => navigate('/')}>
                <FiHome className="w-5 h-5" />
                ホームへ
              </Button>
              <div className="pt-6 mt-4 border-t border-[#e1eaf3] text-left">
                {cancelError && <Msg tone="err">{cancelError}</Msg>}
                {canCancel ? (
                  <>
                    <p className="note mb-3">
                      開催日の前日まで（申込みから1時間以内は当日も）キャンセルできます。{event.price > 0 ? '参加費は全額返金します。' : ''}
                    </p>
                    <Button variant="danger" fullWidth disabled={cancelling} onClick={handleCancel}>
                      {cancelling ? 'キャンセル中' : '申込みをキャンセル'}
                    </Button>
                  </>
                ) : (
                  <p className="note">キャンセル期限（前日まで）を過ぎています。ご事情がある場合は施設へ</p>
                )}
              </div>
            </div>
          </div>
        ) : (
          <>
            <section className="box overflow-hidden mb-5 animate-fade-in-up">
              <img src={event.imageUrl || ILLUST.event} alt="" className="w-full aspect-[3/2] object-cover" />
              <div className="p-4">
                <h2 className="text-[1.3rem] font-extrabold text-ink mb-2">{event.title}</h2>
                <div className="space-y-0">
                  <div className="info-row">
                    <span className="info-icon"><FiCalendar className="w-5 h-5" /></span>
                    <span className="font-bold text-ink">{format(new Date(event.date), 'yyyy年M月d日(E)', { locale: ja })}</span>
                  </div>
                  <div className="info-row">
                    <span className="info-icon"><FiClock className="w-5 h-5" /></span>
                    <span className="font-bold text-ink">{event.startTime} 〜 {event.endTime}</span>
                  </div>
                  <div className="info-row">
                    <span className="info-icon"><FiMapPin className="w-5 h-5" /></span>
                    <span className="font-bold text-ink">{getLocationName(event.location)}</span>
                  </div>
                  {event.capacity > 0 && (
                    <div className="info-row">
                      <span className="info-icon"><FiUsers className="w-5 h-5" /></span>
                      <span className="font-bold text-ink">
                        {event.currentCount}/{event.capacity}名
                        {isFull && <span className="ml-1 text-red-500">（満員）</span>}
                      </span>
                    </div>
                  )}
                </div>
                {event.description && (
                  <p className="mt-3 text-[0.95rem] text-ink-soft leading-[1.9] whitespace-pre-wrap">{event.description}</p>
                )}
              </div>
              <div className="px-4 py-3 bg-primary-50/70 flex justify-between items-baseline">
                <span className="text-ink-soft font-bold">参加費</span>
                <span className="text-[1.6rem] font-extrabold text-primary-600">
                  {event.price > 0 ? `¥${event.price.toLocaleString()}` : '無料'}
                </span>
              </div>
            </section>

            {cancelled && <Msg tone="ok">{cancelled}</Msg>}
            {event.price > 0 && (
              <p className="mb-4 flex items-center gap-2 note">
                <FiCreditCard className="w-4 h-4 flex-shrink-0" />
                申込み時にカードか PayPay で支払い
              </p>
            )}
            {paymentResult === 'cancelled' && !error && !cancelled && (
              <Msg tone="warn">
                <FiAlertTriangle className="inline w-4 h-4 mr-1" />
                お支払いが終わっていないため、申込みはまだです
              </Msg>
            )}
            {error && <Msg tone="err">{error}</Msg>}
          </>
        )}
      </main>

      {!registered && (
        <div className="footer-bar">
          <Button fullWidth loading={registering} disabled={isFull} onClick={handleRegister}>
            {isFull ? '満員です' : event.price > 0 ? `申し込む ¥${event.price.toLocaleString()}` : '申し込む'}
          </Button>
        </div>
      )}
    </div>
  );
};
