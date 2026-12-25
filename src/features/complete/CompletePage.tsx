import React from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { format } from 'date-fns';
import { ja } from 'date-fns/locale';
import { FiCopy, FiHome, FiStar, FiFileText, FiLoader, FiCalendar, FiClock, FiMapPin, FiCheck, FiMail, FiDownload } from 'react-icons/fi';
import { FlowSteps } from '../../components/common/FlowSteps';
import { FACILITY_ILLUST, ILLUST } from '../../lib/illust';
import { ContactSection } from '../../components/common/ContactSection';
import { Header } from '../../components/common/Header';
import { Button } from '../../components/common/Button';
import { Loading } from '../../components/common/Loading';
import { checkinApi, Checkin, LocationId } from '../../lib/api';
import { LOCATION_FACILITIES, getLocationName } from '../../lib/locations';
import { calculateEndTime } from '../../lib/price';
import { useCheckinStore } from '../../stores/checkinStore';
import { buildGoogleCalendarUrl } from '../../lib/gcal';
import clsx from 'clsx';
import { FiKey } from 'react-icons/fi';

// 拠点別の入館手順（絵＋短い言葉）
function getEntrySteps(location: LocationId, facilityType: string): { img: string; text: string }[] {
  if (location === 'YABASE') {
    return [
      { img: ILLUST.stepPhone, text: '番号を確認' },
      { img: ILLUST.stepDoor, text: '入口で入力' },
      { img: ILLUST.stepEnter, text: '開いたら入館' },
    ];
  }
  // ASP: 玄関扉 + 施設別ロック（2段階）
  const facilityName = facilityType === 'GYM' ? '体育館' : 'ジム';
  return [
    { img: ILLUST.stepDoor, text: '玄関で入力' },
    { img: ILLUST.stepDoor2, text: `${facilityName}の前でも` },
    { img: ILLUST.stepEnter, text: '開いたら開始' },
  ];
}

// 暗証番号を 1 けたずつ大きく見せる
const PinDigits: React.FC<{ pin?: string; big?: boolean }> = ({ pin, big }) => (
  <div className="flex items-center justify-center gap-2">
    {pin?.split('').map((digit, i) => (
      <span
        key={i}
        className={clsx(
          'bg-white text-primary-700 rounded-2xl flex items-center justify-center font-extrabold animate-scale-in',
          big ? 'w-16 h-20 text-[2.6rem]' : 'w-12 h-14 text-[1.9rem]'
        )}
        style={{ animationDelay: `${0.2 + i * 0.08}s` }}
      >
        {digit}
      </span>
    ))}
  </div>
);


export const CompletePage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const checkinId = searchParams.get('checkinId');
  const groupId = searchParams.get('groupId');
  const isMock = searchParams.get('mock') === 'true';
  const store = useCheckinStore();
  const { reset } = store;

  const [checkin, setCheckin] = React.useState<Checkin | null>(null);
  const [groupCheckins, setGroupCheckins] = React.useState<Checkin[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState<string | null>(null);
  const [receiptLoading, setReceiptLoading] = React.useState(false);
  const [showReceipt, setShowReceipt] = React.useState(false);
  const [recipientInput, setRecipientInput] = React.useState('');
  const [emailInput, setEmailInput] = React.useState('');
  const [emailSending, setEmailSending] = React.useState(false);
  const [emailMsg, setEmailMsg] = React.useState('');

  const isMultiDate = groupCheckins.length > 1;

  React.useEffect(() => {
    // モックモード: ストアのデータからモックcheckinを作成
    if (isMock && store.location && store.date && store.startTime) {
      if (store.multiDateMode && store.dates.length > 1) {
        // 複数日モック
        const mocks = store.dates.map((d, i) => ({
          id: `mock-${Date.now()}-${i}`,
          location: store.location!,
          facilityType: store.facilityType || 'GYM',
          date: d.toISOString().split('T')[0],
          startTime: store.startTime!,
          duration: store.duration,
          totalPrice: Math.max(0, Math.floor((store.totalPrice - store.couponDiscount - store.memberDiscount) / store.dates.length)),
          pinCode: Math.floor(1000 + Math.random() * 9000).toString(),
          status: 'PAID' as const,
        } as Checkin));
        setGroupCheckins(mocks);
        setCheckin(mocks[0]);
      } else {
        const mockPin = Math.floor(1000 + Math.random() * 9000).toString();
        const mock = {
          id: 'mock-' + Date.now(),
          location: store.location,
          facilityType: store.facilityType || 'GYM',
          date: store.date.toISOString().split('T')[0],
          startTime: store.startTime,
          duration: store.duration,
          totalPrice: Math.max(0, store.totalPrice - store.couponDiscount - store.memberDiscount),
          pinCode: mockPin,
          status: 'PAID' as const,
        } as Checkin;
        setCheckin(mock);
      }
      setIsLoading(false);
      return;
    }

    if (!checkinId) {
      setError('予約情報が見つかりません');
      setIsLoading(false);
      return;
    }

    // グループ予約の場合は全checkinを取得
    if (groupId) {
      checkinApi.getByGroup(groupId)
        .then((data) => {
          setGroupCheckins(data);
          setCheckin(data[0] || null);
          setIsLoading(false);
        })
        .catch(() => {
          // フォールバック: 単一チェックイン取得
          checkinApi.getById(checkinId)
            .then((data) => {
              setCheckin(data);
              setIsLoading(false);
            })
            .catch(() => {
              setError('予約情報が見つかりません');
              setIsLoading(false);
            });
        });
    } else {
      checkinApi.getById(checkinId)
        .then((data) => {
          setCheckin(data);
          setIsLoading(false);
        })
        .catch(() => {
          setError('予約情報が見つかりません');
          setIsLoading(false);
        });
    }
  }, [checkinId, groupId, isMock]);

  const handleCopyPin = async (pin: string, id: string) => {
    await navigator.clipboard.writeText(pin);
    setCopied(id);
    setTimeout(() => setCopied(null), 2000);
  };

  const handleDownloadReceipt = async () => {
    const targetId = checkinId || checkin?.id;
    if (!targetId || isMock) return;
    setReceiptLoading(true);
    try {
      const { pdf } = await checkinApi.getReceipt(targetId, recipientInput);
      // Base64をBlobに変換してダウンロード
      const byteCharacters = atob(pdf);
      const byteNumbers = new Array(byteCharacters.length);
      for (let i = 0; i < byteCharacters.length; i++) {
        byteNumbers[i] = byteCharacters.charCodeAt(i);
      }
      const byteArray = new Uint8Array(byteNumbers);
      const blob = new Blob([byteArray], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `receipt_${targetId.substring(0, 8)}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setShowReceipt(false);
    } catch (e) {
      console.error('Receipt download error:', e);
    } finally {
      setReceiptLoading(false);
    }
  };

  const handleEmailReceipt = async () => {
    const targetId = checkinId || checkin?.id;
    if (!targetId || isMock) return;
    if (!emailInput.trim()) {
      setEmailMsg('メールアドレスを入力してください');
      return;
    }
    setEmailSending(true);
    setEmailMsg('');
    try {
      await checkinApi.emailReceipt(targetId, emailInput, recipientInput);
      setEmailMsg('送信しました');
      setTimeout(() => { setShowReceipt(false); setEmailMsg(''); }, 1500);
    } catch (err) {
      setEmailMsg(err instanceof Error ? err.message : 'メール送信に失敗しました');
    } finally {
      setEmailSending(false);
    }
  };

  const openReceipt = () => {
    setRecipientInput('');
    setEmailInput('');
    setEmailMsg('');
    setShowReceipt(true);
  };

  const handleBackHome = () => {
    reset();
    navigate('/');
  };

  const handleAddToGCal = (c: Checkin) => {
    const locName = getLocationName((c.location || 'ASP') as LocationId);
    const fac = (LOCATION_FACILITIES[(c.location || 'ASP') as LocationId] || []).find((f) => f.id === c.facilityType);
    const endTime = calculateEndTime(c.startTime, c.duration);
    const url = buildGoogleCalendarUrl({
      title: `${locName} ${fac?.name || ''}`.trim(),
      startJst: `${c.date}T${c.startTime}:00`,
      endJst: `${c.date}T${endTime}:00`,
      description: c.pinCode ? `入館PIN: ${c.pinCode}` : undefined,
      location: locName,
    });
    window.open(url, '_blank');
  };

  if (isLoading) {
    return <Loading fullScreen text="読み込み中..." />;
  }

  if (error || !checkin) {
    return (
      <div className="min-h-screen bg-[#f2f7fc] flex items-center justify-center p-4">
        <div className="text-center">
          <img src={ILLUST.empty} alt="" className="w-40 h-40 mx-auto object-contain mix-blend-multiply mb-2" />
          <p className="text-red-500 font-bold mb-4">{error || '予約情報が見つかりません'}</p>
          <Button onClick={() => navigate('/')}>ホームに戻る</Button>
        </div>
      </div>
    );
  }

  const loc = (checkin.location || 'ASP') as LocationId;
  const locationName = getLocationName(loc);
  const facilities = LOCATION_FACILITIES[loc] || [];
  const facility = facilities.find((f) => f.id === checkin.facilityType);
  const entrySteps = getEntrySteps(loc, checkin.facilityType);

  // 合計金額
  const grandTotal = isMultiDate
    ? groupCheckins.reduce((sum, c) => sum + c.totalPrice, 0)
    : checkin.totalPrice;

  const PinActions: React.FC<{ c: Checkin }> = ({ c }) => (
    <div className="grid grid-cols-2 gap-2 mt-4">
      <button
        onClick={() => handleCopyPin(c.pinCode || '', c.id)}
        className="btn btn-sm bg-white text-primary-700 shadow-[0_4px_0_0_#163b60]"
      >
        {copied === c.id ? <FiCheck className="w-5 h-5" /> : <FiCopy className="w-5 h-5" />}
        {copied === c.id ? 'コピー済' : 'コピー'}
      </button>
      <button
        onClick={() => handleAddToGCal(c)}
        className="btn btn-sm bg-white text-primary-700 shadow-[0_4px_0_0_#163b60]"
      >
        <FiCalendar className="w-5 h-5" />
        カレンダー
      </button>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f2f7fc]">
      <Header title="予約完了" />

      <main className="px-4 pt-4 pb-52">
        <FlowSteps current={5} />

        {/* 完了メッセージ */}
        <div className="text-center animate-fade-in-up">
          <h2 className="mt-2 text-[1.5rem] font-extrabold text-ink">予約が完了しました</h2>
        </div>

        {/* 暗証番号 */}
        {isMultiDate ? (
          <div className="space-y-3 mt-5">
            {groupCheckins.map((c, index) => (
              <div
                key={c.id}
                className="bg-primary-500 rounded-3xl p-4 text-white animate-fade-in-up"
                style={{ animationDelay: `${0.1 * index}s` }}
              >
                <div className="flex items-center justify-between mb-3">
                  <p className="font-extrabold">
                    {format(new Date(c.date), 'M/d(E)', { locale: ja })} {c.startTime}〜
                  </p>
                  <span className="text-[0.84rem] font-bold text-primary-100">
                    {index + 1}/{groupCheckins.length}
                  </span>
                </div>
                <PinDigits pin={c.pinCode} />
                <PinActions c={c} />
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-5 bg-primary-500 rounded-3xl p-5 text-white animate-fade-in-up relative overflow-hidden">
            <div className="absolute -top-12 -right-12 w-36 h-36 bg-white/10 rounded-full" />
            <p className="relative flex items-center justify-center gap-2 font-extrabold mb-3">
              <FiKey className="w-5 h-5" />
              入館の暗証番号
            </p>
            <div className="relative">
              <PinDigits pin={checkin.pinCode} big />
              <PinActions c={checkin} />
            </div>
          </div>
        )}

        <p className="mt-3 flex items-center justify-center gap-1.5 text-[0.9rem] font-bold text-sun-700">
          <FiClock className="w-4 h-4" />
          開始10分前〜終了まで使えます
        </p>

        {/* 入館方法（絵で見せる） */}
        <section className="mt-8 animate-fade-in-up">
          <h3 className="sec-title">
            <span className="sec-num"><FiKey className="w-4 h-4" /></span>
            入館のしかた
          </h3>
          <ol className="grid grid-cols-3 gap-2">
            {entrySteps.map((s, i) => (
              <li key={i} className="flex flex-col items-center text-center">
                <div className="relative w-full aspect-square rounded-2xl bg-white border border-[#e1eaf3] overflow-hidden">
                  <img src={s.img} alt="" className="w-full h-full object-contain" />
                  <span className="absolute top-1.5 left-1.5 w-7 h-7 rounded-lg bg-sun-500 text-white text-[0.9rem] font-extrabold flex items-center justify-center">
                    {i + 1}
                  </span>
                </div>
                <span className="mt-1.5 text-[0.82rem] font-bold text-ink-soft leading-[1.6]">{s.text}</span>
              </li>
            ))}
          </ol>
        </section>

        {/* 予約内容（表示のみ） */}
        <section className="mt-8 box px-4 py-2 animate-fade-in-up">
          <div className="flex items-center gap-3 py-2 border-b border-[#e1eaf3]">
            <img
              src={FACILITY_ILLUST[(facility?.id || 'GYM') as keyof typeof FACILITY_ILLUST]}
              alt=""
              className="w-14 h-14 rounded-xl bg-white object-contain flex-shrink-0"
            />
            <p className="font-extrabold text-ink">{facility?.name || checkin.facilityType}</p>
          </div>
          <div className="info-row">
            <span className="info-icon"><FiMapPin className="w-5 h-5" /></span>
            <span className="font-bold text-ink">{locationName}</span>
          </div>
          <div className="info-row !items-start">
            <span className="info-icon"><FiCalendar className="w-5 h-5" /></span>
            <div className="pt-1.5 font-bold text-ink">
              {isMultiDate
                ? groupCheckins.map((c, i) => <p key={i}>{format(new Date(c.date), 'yyyy年M月d日(E)', { locale: ja })}</p>)
                : format(new Date(checkin.date), 'yyyy年M月d日(E)', { locale: ja })}
            </div>
          </div>
          <div className="info-row">
            <span className="info-icon"><FiClock className="w-5 h-5" /></span>
            <span className="font-bold text-ink">
              {checkin.startTime} 〜 {calculateEndTime(checkin.startTime, checkin.duration)}
            </span>
          </div>
          <div className="flex justify-between items-baseline py-3 border-t border-[#e1eaf3] mt-1">
            <span className="text-ink-soft font-bold">お支払い</span>
            <span className="text-[1.4rem] font-extrabold text-primary-600">¥{grandTotal.toLocaleString()}</span>
          </div>
        </section>
        <div className="mt-8">
          <ContactSection />
        </div>
      </main>

      {/* 固定フッター */}
      <div className="footer-bar space-y-3">
        <div className={clsx('grid gap-2', !isMock ? 'grid-cols-2' : 'grid-cols-1')}>
          {!isMock && (
            <Button variant="secondary" fullWidth onClick={openReceipt} disabled={receiptLoading}>
              {receiptLoading ? <FiLoader className="w-5 h-5 animate-spin" /> : <FiFileText className="w-5 h-5" />}
              領収書
            </Button>
          )}
          <Button variant="secondary" fullWidth onClick={handleBackHome}>
            <FiHome className="w-5 h-5" />
            ホーム
          </Button>
        </div>
        <Button
          variant="accent"
          fullWidth
          onClick={() => navigate(`/review?checkinId=${checkinId || checkin?.id || ''}&mock=${isMock}`)}
        >
          <FiStar className="w-5 h-5" />
          レビューを書く
        </Button>
      </div>

      {/* 領収書 宛名編集モーダル */}
      {showReceipt && (
        <div
          className="fixed inset-0 z-[60] bg-black/40 flex items-end sm:items-center justify-center p-3"
          onClick={() => (receiptLoading || emailSending ? null : setShowReceipt(false))}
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
              <Button variant="secondary" fullWidth onClick={() => setShowReceipt(false)} disabled={receiptLoading || emailSending}>
                閉じる
              </Button>
              <Button fullWidth onClick={handleDownloadReceipt} disabled={receiptLoading || emailSending}>
                <FiDownload className="w-5 h-5" />
                {receiptLoading ? '作成中' : '保存'}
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
              <Button variant="secondary" fullWidth onClick={handleEmailReceipt} disabled={emailSending || receiptLoading}>
                <FiMail className="w-5 h-5" />
                {emailSending ? '送信中' : '送る'}
              </Button>
              {emailMsg && (
                <p className={`text-[0.88rem] font-bold mt-2 text-center ${emailMsg === '送信しました' ? 'text-green-600' : 'text-red-500'}`}>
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
