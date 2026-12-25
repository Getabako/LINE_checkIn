import React from 'react';
import { useNavigate } from 'react-router-dom';
import { format, addDays, isToday, isTomorrow, getDay, isSameDay, startOfDay } from 'date-fns';
import { ja } from 'date-fns/locale';
import { FiCheck, FiCalendar, FiRepeat, FiChevronLeft, FiChevronRight, FiX, FiUsers, FiRotateCcw, FiClock, FiArrowRight } from 'react-icons/fi';
import { FlowSteps } from '../../components/common/FlowSteps';
import { FACILITY_ILLUST } from '../../lib/illust';
import { Header } from '../../components/common/Header';
import { Button } from '../../components/common/Button';
import { Loading } from '../../components/common/Loading';
import { useCheckinStore } from '../../stores/checkinStore';
import { LOCATION_FACILITIES, getLocationName } from '../../lib/locations';
import {
  LOCATION_TIME_SLOTS,
  calculatePrice,
  calculateEndTime,
  getAvailableDurations,
} from '../../lib/price';
import { checkinApi, membershipApi, AvailabilityInfo, LocationId, FacilityType } from '../../lib/api';
import clsx from 'clsx';

const WEEKDAY_LABELS = ['日', '月', '火', '水', '木', '金', '土'];

// ダイヤル式の数値ピッカー（1列分・無限ループ）: 値のリストを複数回並べ、
// 端に近づいたら中央のコピーへ巻き戻すことで永久に回せるようにする
const DIAL_ITEM_H = 36;
const DIAL_REPEAT = 7; // 奇数にして中央のコピーを基準にする
const DialColumn: React.FC<{
  values: number[];
  value: number;
  onChange: (v: number) => void;
}> = ({ values, value, onChange }) => {
  const len = values.length;
  const base = Math.floor(DIAL_REPEAT / 2) * len;
  const ref = React.useRef<HTMLDivElement>(null);
  const timer = React.useRef<number | null>(null);

  const centerTo = (v: number) => {
    const el = ref.current;
    if (!el) return;
    el.scrollTop = (base + Math.max(0, values.indexOf(v))) * DIAL_ITEM_H;
  };

  // 初期位置は中央のコピーへ
  React.useEffect(() => {
    centerTo(value);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 外部から値が変わったときだけ位置を合わせる
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const cur = Math.round(el.scrollTop / DIAL_ITEM_H);
    if (values[((cur % len) + len) % len] !== value) centerTo(value);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const handleScroll = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const el = ref.current;
      if (!el) return;
      const i = Math.round(el.scrollTop / DIAL_ITEM_H);
      const v = values[((i % len) + len) % len];
      // 端に寄ってきたら同じ数字を指したまま中央のコピーへ巻き戻す
      if (i < len || i >= (DIAL_REPEAT - 1) * len) centerTo(v);
      if (v !== value) onChange(v);
    }, 120);
  };

  return (
    <div className="relative">
      <div
        ref={ref}
        onScroll={handleScroll}
        className="w-16 overflow-y-auto snap-y snap-mandatory rounded-xl bg-white border-2 border-[#d5e1ee] shadow-field [&::-webkit-scrollbar]:hidden"
        style={{ height: DIAL_ITEM_H * 3, scrollbarWidth: 'none' }}
      >
        <div style={{ height: DIAL_ITEM_H }} />
        {Array.from({ length: DIAL_REPEAT }, (_, copy) =>
          values.map((v) => (
            <div
              key={`${copy}-${v}`}
              className={clsx(
                'flex items-center justify-center snap-center transition-colors',
                v === value ? 'text-primary-700 text-2xl font-extrabold' : 'text-gray-300 text-lg font-bold'
              )}
              style={{ height: DIAL_ITEM_H }}
            >
              {v}
            </div>
          ))
        )}
        <div style={{ height: DIAL_ITEM_H }} />
      </div>
      {/* 中央の選択帯 */}
      <div
        className="pointer-events-none absolute left-1 right-1 top-1/2 -translate-y-1/2 border-y-2 border-primary-300/70"
        style={{ height: DIAL_ITEM_H }}
      />
    </div>
  );
};

// 回数ダイヤル: 10の位と1の位を別々のダイヤルで選択
const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const CountDial: React.FC<{ value: number; onChange: (v: number) => void }> = ({ value, onChange }) => {
  const tens = Math.floor(value / 10);
  const ones = value % 10;
  const set = (t: number, o: number) => onChange(Math.max(1, t * 10 + o));
  return (
    <div className="flex items-center justify-center gap-2">
      <DialColumn values={DIGITS} value={tens} onChange={(t) => set(t, ones)} />
      <DialColumn values={DIGITS} value={ones} onChange={(o) => set(tens, o)} />
      <span className="text-lg font-extrabold text-primary-700 ml-1">回</span>
    </div>
  );
};

// その週の日曜を返す
const sundayOf = (d: Date): Date => {
  const s = startOfDay(d);
  return addDays(s, -getDay(s));
};

// 月カレンダーで日付を選んでジャンプするポップオーバー
const MonthJumpCalendar: React.FC<{
  minDate: Date;
  maxDate: Date;
  onPick: (d: Date) => void;
  onClose: () => void;
}> = ({ minDate, maxDate, onPick, onClose }) => {
  const [viewMonth, setViewMonth] = React.useState<Date>(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  const minD = startOfDay(minDate);
  const maxD = startOfDay(maxDate);
  const firstDay = viewMonth;
  const daysInMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 0).getDate();
  const leadingBlanks = getDay(firstDay);
  const cells: (Date | null)[] = [
    ...Array.from({ length: leadingBlanks }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => new Date(viewMonth.getFullYear(), viewMonth.getMonth(), i + 1)),
  ];

  const prevMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() - 1, 1);
  const nextMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 1);
  // 前月/翌月に予約可能日が1日でもあるか
  const canPrevMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth(), 0) >= minD;
  const canNextMonth = nextMonth <= maxD;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6" onClick={onClose}>
      <div className="w-full max-w-sm bg-white rounded-3xl shadow-xl p-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-3">
          <button type="button" onClick={() => canPrevMonth && setViewMonth(prevMonth)} disabled={!canPrevMonth}
            className="tap-round" aria-label="前の月">
            <FiChevronLeft className="w-5 h-5" />
          </button>
          <p className="text-lg font-extrabold text-ink">{format(viewMonth, 'yyyy年M月', { locale: ja })}</p>
          <button type="button" onClick={() => canNextMonth && setViewMonth(nextMonth)} disabled={!canNextMonth}
            className="tap-round" aria-label="次の月">
            <FiChevronRight className="w-5 h-5" />
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center mb-1">
          {WEEKDAY_LABELS.map((w, i) => (
            <span key={w} className={clsx('text-[11px] font-semibold', i === 0 ? 'text-red-400' : i === 6 ? 'text-blue-400' : 'text-gray-400')}>{w}</span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {cells.map((d, i) => {
            if (!d) return <span key={`b${i}`} />;
            const selectable = d >= minD && d <= maxD;
            const dow = getDay(d);
            return (
              <button
                key={d.toISOString()}
                type="button"
                disabled={!selectable}
                onClick={() => { onPick(d); onClose(); }}
                className={clsx(
                  'h-11 rounded-xl text-[0.95rem] font-bold transition-colors',
                  !selectable
                    ? 'text-gray-200 cursor-not-allowed'
                    : isToday(d)
                      ? 'bg-primary-500 text-white'
                      : clsx('hover:bg-primary-50', dow === 0 ? 'text-red-500' : dow === 6 ? 'text-blue-500' : 'text-gray-700')
                )}
              >
                {d.getDate()}
              </button>
            );
          })}
        </div>
        <p className="note text-center mt-3">日付をタップ → その週の空きへ（90日先まで）</p>
      </div>
    </div>
  );
};

// 週間タイムテーブル（曜日 × 時間で空き状況を一覧表示・Labola風）
const WeeklyTimetable: React.FC<{
  location: LocationId;
  facilityType: FacilityType;
  selectedDate: Date | null;
  selectedStartTime: string | null;
  minDate: Date;
  maxDate: Date;
  onSelectSlot: (date: Date, startTime: string) => void;
}> = ({ location, facilityType, selectedDate, selectedStartTime, minDate, maxDate, onSelectSlot }) => {
  const [weekStart, setWeekStart] = React.useState<Date>(() => sundayOf(selectedDate || new Date()));
  const [data, setData] = React.useState<{ openHour: number; closeHour: number; timetable: Record<string, Record<string, number>> } | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [showJump, setShowJump] = React.useState(false);

  const capacity = facilityType === 'TRAINING_SHARED' ? 10 : 1;
  const weekDays = React.useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart]);
  const minD = startOfDay(minDate);
  const maxD = startOfDay(maxDate);

  React.useEffect(() => {
    setLoading(true);
    const dateStrs = weekDays.map((d) => format(d, 'yyyy-MM-dd'));
    checkinApi.getTimetable({ location, facilityType, dates: dateStrs })
      .then(setData)
      .catch(() => setData(null))
      .finally(() => setLoading(false));
  }, [location, facilityType, weekStart]);

  const openHour = data?.openHour ?? (location === 'ASP' ? 8 : 7);
  const closeHour = data?.closeHour ?? 21;
  const hours = React.useMemo(
    () => Array.from({ length: closeHour - openHour }, (_, i) => openHour + i),
    [openHour, closeHour]
  );

  const canPrev = weekStart > minD;
  const canNext = addDays(weekStart, 6) < maxD;

  return (
    <div className="border border-[#e1eaf3] rounded-2xl bg-white overflow-hidden">
      {/* 週ナビ */}
      <div className="px-3 pt-3 pb-3 bg-white border-b border-[#e1eaf3]">
        <div className="flex items-center justify-between">
          <button type="button" onClick={() => canPrev && setWeekStart(addDays(weekStart, -7))} disabled={!canPrev}
            className="tap-round"
            aria-label="前の週">
            <FiChevronLeft className="w-5 h-5" />
          </button>
          <p className="text-[1.1rem] font-extrabold text-ink">
            {format(weekStart, 'M/d', { locale: ja })} <span className="text-gray-400 font-normal">〜</span> {format(addDays(weekStart, 6), 'M/d', { locale: ja })}
          </p>
          <button type="button" onClick={() => canNext && setWeekStart(addDays(weekStart, 7))} disabled={!canNext}
            className="tap-round"
            aria-label="次の週">
            <FiChevronRight className="w-5 h-5" />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2 mt-3">
          <button type="button" onClick={() => setWeekStart(sundayOf(new Date()))} className="btn-white btn-sm">
            <FiRotateCcw className="w-4 h-4" />
            今週
          </button>
          <button type="button" onClick={() => setShowJump(true)} className="btn-blue btn-sm">
            <FiCalendar className="w-4 h-4" />
            日付から
          </button>
        </div>
      </div>

      {loading ? (
        <div className="py-10">
          <Loading text="空きを確認中..." />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="border-collapse text-center select-none">
            <thead>
              <tr className="bg-primary-50">
                <th className="sticky left-0 z-10 bg-primary-50 px-2 py-2 text-[0.75rem] font-bold text-ink-soft border-b border-r border-[#e1eaf3] min-w-[72px]"></th>
                {hours.map((h) => (
                  <th key={h} className="px-1 py-2 text-[0.8rem] font-extrabold text-primary-700 border-b border-[#e1eaf3] min-w-[46px]">
                    {h}時
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {weekDays.map((d) => {
                const dStr = format(d, 'yyyy-MM-dd');
                const inRange = d >= minD && d <= maxD;
                const dow = getDay(d);
                const dayHours = data?.timetable[dStr] || {};
                return (
                  <tr key={dStr}>
                    <td className={clsx(
                      'sticky left-0 z-10 bg-white px-2 py-1 text-[0.82rem] font-bold border-b border-r border-[#e1eaf3] whitespace-nowrap',
                      dow === 0 ? 'text-red-500' : dow === 6 ? 'text-primary-500' : 'text-ink'
                    )}>
                      {format(d, 'M/d', { locale: ja })}({WEEKDAY_LABELS[dow]})
                    </td>
                    {hours.map((h) => {
                      const count = Number(dayHours[h] || 0);
                      const remaining = capacity - count;
                      const bookable = inRange && remaining > 0;
                      const selected = selectedDate != null && isSameDay(d, selectedDate) && selectedStartTime === `${String(h).padStart(2, '0')}:00`;
                      let cell: React.ReactNode;
                      if (!inRange) {
                        cell = <span className="text-gray-200">-</span>;
                      } else if (facilityType === 'TRAINING_SHARED') {
                        cell = <span className={clsx('font-extrabold', bookable ? 'text-emerald-600' : 'text-red-400')}>{count}</span>;
                      } else if (count > 0) {
                        cell = <FiX className="w-3.5 h-3.5 text-[#b8c4d1]" />;
                      } else {
                        cell = <span className="w-5 h-5 rounded-full border-[3px] border-emerald-500" />;
                      }
                      return (
                        <td key={h} className="p-[3px] border-b border-[#f0f4f8]">
                          <button
                            type="button"
                            onClick={() => bookable && onSelectSlot(d, `${String(h).padStart(2, '0')}:00`)}
                            disabled={!bookable}
                            className={clsx(
                              'w-full h-10 rounded-lg text-[0.85rem] flex items-center justify-center transition-colors',
                              selected
                                ? 'bg-primary-500 text-white shadow-press-sm'
                                : !inRange
                                  ? 'bg-transparent cursor-not-allowed'
                                  : count >= capacity
                                    ? 'bg-[#eef1f5] cursor-not-allowed'
                                    : 'bg-emerald-50 active:bg-emerald-100'
                            )}
                          >
                            {selected ? <FiCheck className="w-5 h-5" /> : cell}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* 月カレンダーで日付ジャンプ */}
      {showJump && (
        <MonthJumpCalendar
          minDate={minD}
          maxDate={maxD}
          onPick={(d) => setWeekStart(sundayOf(d))}
          onClose={() => setShowJump(false)}
        />
      )}

      {/* 凡例 */}
      <div className="flex items-center justify-center flex-wrap gap-x-4 gap-y-1 px-2 py-2.5 text-[0.84rem] font-bold text-ink-soft border-t border-[#e1eaf3]">
        <span className="inline-flex items-center gap-1.5"><span className="w-6 h-6 rounded-md bg-emerald-50 flex items-center justify-center"><span className="w-3.5 h-3.5 rounded-full border-[2.5px] border-emerald-500" /></span>空き</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-6 h-6 rounded-md bg-[#eef1f5] flex items-center justify-center"><FiX className="w-3 h-3 text-[#b8c4d1]" /></span>予約済</span>
        {facilityType === 'TRAINING_SHARED' && <span className="inline-flex items-center gap-1"><FiUsers className="w-4 h-4" />数字＝人数（定員{capacity}）</span>}
      </div>
    </div>
  );
};

export const CheckinPage: React.FC = () => {
  const navigate = useNavigate();
  const {
    location,
    facilityType,
    date,
    startTime,
    duration,
    multiDateMode,
    dates,
    recurringType,
    recurringCount,
    recurringEndDate,
    setRecurringEndDate,
    setDate,
    setStartTime,
    setDuration,
    setTotalPrice,
    setMultiDateMode,
    toggleDate,
    setRecurring,
    setDates,
  } = useCheckinStore();

  React.useEffect(() => {
    if (!location || !facilityType) {
      navigate('/');
    }
  }, [location, facilityType, navigate]);

  // 繰り返しの指定方法: 回数 or 終了日（カードのタップで切り替え）
  const [recurMode, setRecurMode] = React.useState<'COUNT' | 'UNTIL'>('COUNT');

  // 予約可能期間: 当日から90日先まで（通常会員、約3ヶ月）
  const RESERVABLE_DAYS = 90;
  const dateOptions = React.useMemo(() => {
    return Array.from({ length: RESERVABLE_DAYS }, (_, i) => addDays(new Date(), i));
  }, []);

  // 単一日の料金
  const priceInfo = React.useMemo(() => {
    if (!location || !facilityType || !startTime) return null;
    if (multiDateMode) {
      if (dates.length === 0) return null;
      // 複数日: 各日の料金を合計
      let total = 0;
      const allBreakdowns: { hour: number; price: number }[] = [];
      for (const d of dates) {
        const result = calculatePrice(location, facilityType, d, startTime, duration);
        total += result.totalPrice;
        allBreakdowns.push(...result.breakdown);
      }
      return { totalPrice: total, breakdown: allBreakdowns, dateCount: dates.length };
    }
    if (!date) return null;
    const result = calculatePrice(location, facilityType, date, startTime, duration);
    return { ...result, dateCount: 1 };
  }, [location, facilityType, date, dates, startTime, duration, multiDateMode]);

  // 相席プランが無料の会員区分（社員）は、相席プランの利用時間に上限を付けない
  const [sharedFree, setSharedFree] = React.useState(false);
  React.useEffect(() => {
    membershipApi.get()
      .then((res) => setSharedFree(res.membership?.memberType?.sharedDiscountType === 'FREE'))
      .catch(() => { /* 会員情報が取れないときは通常の上限のまま */ });
  }, []);
  const noLimit = sharedFree && facilityType === 'TRAINING_SHARED';

  const availableDurations = React.useMemo(() => {
    if (!startTime) return [1, 2, 3, 4];
    return getAvailableDurations(startTime, noLimit);
  }, [startTime, noLimit]);

  React.useEffect(() => {
    if (startTime && !availableDurations.includes(duration)) {
      setDuration(availableDurations[availableDurations.length - 1] || 1);
    }
  }, [startTime, duration, availableDurations, setDuration]);

  // 定期予約: 日付自動生成（終了日モードなら終了日まで、回数モードなら回数分）
  React.useEffect(() => {
    if (!multiDateMode || !recurringType || !date) return;
    const interval = recurringType === 'BIWEEKLY' ? 14 : 7;
    const maxDate = addDays(startOfDay(new Date()), RESERVABLE_DAYS - 1);
    const generated: Date[] = [];
    if (recurMode === 'UNTIL' && recurringEndDate) {
      const end = startOfDay(recurringEndDate) <= maxDate ? startOfDay(recurringEndDate) : maxDate;
      for (let d = date; startOfDay(d) <= end; d = addDays(d, interval)) {
        generated.push(d);
      }
    } else {
      for (let i = 0; i < recurringCount; i++) {
        const d = addDays(date, interval * i);
        if (startOfDay(d) > maxDate) break;
        generated.push(d);
      }
    }
    setDates(generated);
  }, [recurringType, recurringCount, recurringEndDate, recurMode, date, multiDateMode, setDates]);

  // 空き状況の取得
  const [availability, setAvailability] = React.useState<Record<string, AvailabilityInfo>>({});

  React.useEffect(() => {
    if (!location || !facilityType) return;
    const dateStrs = dateOptions.map((d) => format(d, 'yyyy-MM-dd'));
    checkinApi.getAvailability({
      location,
      facilityType,
      dates: dateStrs,
      startTime: startTime || undefined,
      duration: startTime ? duration : undefined,
    }).then(setAvailability).catch(() => setAvailability({}));
  }, [location, facilityType, startTime, duration, dateOptions]);

  const getAvailabilityLabel = (d: Date): { text: string; color: string } | null => {
    const key = format(d, 'yyyy-MM-dd');
    const info = availability[key];
    if (!info) return null;
    switch (info.status) {
      case 'full': return { text: '×', color: 'text-red-500' };
      case 'few': return { text: '△', color: 'text-amber-500' };
      case 'available': return { text: '○', color: 'text-emerald-500' };
    }
  };

  const facility = location ? LOCATION_FACILITIES[location]?.find((f) => f.id === facilityType) : null;

  const isDateSelected = (d: Date) => {
    if (multiDateMode) {
      return dates.some((sd) => sd.toDateString() === d.toDateString());
    }
    return date?.toDateString() === d.toDateString();
  };

  const handleDateClick = (d: Date) => {
    if (multiDateMode && !recurringType) {
      toggleDate(d);
      // 複数日モードでは最初の選択日をdateにも設定
      if (!date || dates.length === 0) {
        setDate(d);
      }
    } else {
      setDate(d);
    }
  };

  const handleNext = () => {
    if (priceInfo) {
      setTotalPrice(priceInfo.totalPrice);
      navigate('/payment');
    }
  };

  const canProceed = startTime && priceInfo && (multiDateMode ? dates.length > 0 : !!date);

  return (
    <div className="min-h-screen bg-[#f2f7fc]">
      <Header
        title="日時をえらぶ"
        subtitle={location ? `${getLocationName(location)}｜${facility?.name || ''}` : undefined}
        showBack
      />

      <main className="px-4 pt-4 pb-40">
        <FlowSteps current={3} />

        {/* 選択中の施設（表示のみ） */}
        <div className="flex items-center gap-3 px-3 py-2 box-soft mb-5 animate-fade-in">
          {facilityType && (
            <img src={FACILITY_ILLUST[facilityType]} alt="" className="w-14 h-14 rounded-xl bg-white object-contain flex-shrink-0" />
          )}
          <p className="font-extrabold text-ink">{facility?.name}</p>
        </div>

        {/* 予約モード（押せる 2 択） */}
        <div className="grid grid-cols-2 gap-3 mb-5 animate-fade-in-up">
          <button onClick={() => setMultiDateMode(false)} className={clsx('tap-chip !min-h-[56px] text-[1rem]', !multiDateMode && 'selected')}>
            <FiCalendar className="w-5 h-5" />
            1日だけ
          </button>
          <button onClick={() => setMultiDateMode(true)} className={clsx('tap-chip !min-h-[56px] text-[1rem]', multiDateMode && 'selected')}>
            <FiRepeat className="w-5 h-5" />
            複数日
          </button>
        </div>

        {/* 日時 */}
        <section className="mb-5 animate-fade-in-up">
          {/* 単日モード: 週間タイムテーブルで空き状況を一覧表示 */}
          {!multiDateMode && location && facilityType && (
            <div className="mb-5">
              <h2 className="sec-title">
                <span className="sec-num"><FiCalendar className="w-4 h-4" /></span>
                空いている枠をタップ
              </h2>
              <WeeklyTimetable
                location={location}
                facilityType={facilityType}
                selectedDate={date}
                selectedStartTime={startTime}
                minDate={dateOptions[0]}
                maxDate={dateOptions[dateOptions.length - 1]}
                onSelectSlot={(d, st) => { setDate(d); setStartTime(st); }}
              />
            </div>
          )}

          {/* 複数日モード: 日付を横に並べる */}
          {multiDateMode && (
            <div className="mb-5">
              <h2 className="sec-title">
                <span className="sec-num"><FiCalendar className="w-4 h-4" /></span>
                {recurringType ? '最初の日' : '日付（いくつでも）'}
              </h2>
              <div className="flex gap-2 overflow-x-auto pt-1 pb-3 -mx-4 px-4">
                {dateOptions.map((d) => {
                  const avail = getAvailabilityLabel(d);
                  const isFull = avail?.text === '×';
                  const sel = isDateSelected(d) && !isFull;
                  const dow = getDay(d);
                  return (
                    <button
                      key={d.toISOString()}
                      onClick={() => !isFull && handleDateClick(d)}
                      disabled={isFull}
                      className={clsx('tap-chip relative flex-col !gap-0 flex-shrink-0 min-w-[68px] !py-2', sel && 'selected')}
                    >
                      {sel && (
                        <span className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-sun-500 rounded-full flex items-center justify-center">
                          <FiCheck className="w-3 h-3 text-white" />
                        </span>
                      )}
                      <span className={clsx('text-[0.78rem]', !sel && (dow === 0 ? 'text-red-500' : dow === 6 ? 'text-primary-500' : 'text-ink-mute'))}>
                        {isToday(d) ? '今日' : isTomorrow(d) ? '明日' : format(d, '(E)', { locale: ja })}
                      </span>
                      <span className="text-[1.05rem] leading-tight">{format(d, 'M/d')}</span>
                      {avail && <span className={clsx('text-[0.8rem] font-extrabold', sel ? 'text-white' : avail.color)}>{avail.text}</span>}
                    </button>
                  );
                })}
              </div>
              {dates.length > 0 && (
                <p className="text-[0.95rem] text-primary-600 font-extrabold">{dates.length}日えらんでいます</p>
              )}
            </div>
          )}

          {/* 開始時間 */}
          <div className="grid grid-cols-1 gap-4">
            <div>
              <label className="flex items-center gap-1.5 text-[0.95rem] font-extrabold text-ink mb-2">
                <FiClock className="w-5 h-5 text-primary-500" />
                開始
              </label>
              <div className="relative">
                <select
                  value={startTime || ''}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="field appearance-none pr-10 font-bold"
                >
                  <option value="">選択</option>
                  {(location ? LOCATION_TIME_SLOTS[location] : []).map((time) => (
                    <option key={time} value={time}>
                      {time}
                    </option>
                  ))}
                </select>
                <FiChevronRight className="absolute right-3 top-1/2 -translate-y-1/2 rotate-90 pointer-events-none text-primary-400 w-5 h-5" />
              </div>
            </div>
            {/* 利用時間（押せるボタンで選ぶ） */}
            <div>
              <label className="flex items-center gap-1.5 text-[0.95rem] font-extrabold text-ink mb-2">
                <FiClock className="w-5 h-5 text-sun-500" />
                利用時間
              </label>
              <div className="grid grid-cols-4 gap-2">
                {(noLimit && startTime ? availableDurations : [1, 2, 3, 4]).map((d) => (
                  <button
                    key={d}
                    onClick={() => setDuration(d)}
                    disabled={!availableDurations.includes(d)}
                    className={clsx('tap-chip', duration === d && 'selected')}
                  >
                    {d}時間
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 選んだ内容（表示のみ） */}
        {startTime && (multiDateMode ? dates.length > 0 : !!date) && (
          <div className="mb-5 px-4 py-3 rounded-2xl bg-primary-50 flex items-center gap-3 animate-fade-in">
            <FiCheck className="w-6 h-6 text-primary-500 flex-shrink-0" />
            <p className="font-extrabold text-primary-800 text-[1.02rem]">
              {!multiDateMode && date ? `${format(date, 'M/d(E)', { locale: ja })} ` : ''}
              {startTime} 〜 {calculateEndTime(startTime, duration)}
            </p>
          </div>
        )}

        {/* 繰り返し設定（複数日モード時）: 基準日を選んだあとに回数・期間を決める */}
        {multiDateMode && (
          <section className="mb-5 box p-4 animate-fade-in-up">
            <h3 className="sec-title !mb-1">
              <span className="sec-num"><FiRepeat className="w-4 h-4" /></span>
              くり返し<span className="text-[0.8rem] font-bold text-ink-mute">（任意）</span>
            </h3>
            <p className="note mb-3">
              {date ? `${format(date, 'M/d(E)', { locale: ja })} から同じ曜日・時間` : '先に最初の日をえらぶ'}
            </p>
            <div className="grid grid-cols-2 gap-3 mb-4">
              <button
                onClick={() => setRecurring(recurringType === 'WEEKLY' ? null : 'WEEKLY', recurringCount)}
                className={clsx('tap-chip', recurringType === 'WEEKLY' && 'selected')}
              >
                毎週
              </button>
              <button
                onClick={() => setRecurring(recurringType === 'BIWEEKLY' ? null : 'BIWEEKLY', recurringCount)}
                className={clsx('tap-chip', recurringType === 'BIWEEKLY' && 'selected')}
              >
                隔週
              </button>
            </div>
            {recurringType && (
              <div className="space-y-3">
                {/* 回数で指定: どこをタップしても選択される */}
                <div
                  onClick={() => setRecurMode('COUNT')}
                  className={clsx(
                    'rounded-2xl p-3 border-2 transition-all cursor-pointer',
                    recurMode === 'COUNT' ? 'border-primary-400 bg-primary-50/60' : 'border-[#e1eaf3] opacity-60'
                  )}
                >
                  <p className="font-extrabold text-ink mb-2 flex items-center gap-2">
                    <span className={clsx(
                      'w-6 h-6 rounded-full border-2 flex items-center justify-center flex-shrink-0',
                      recurMode === 'COUNT' ? 'border-primary-500 bg-primary-500' : 'border-gray-300 bg-white'
                    )}>
                      {recurMode === 'COUNT' && <FiCheck className="w-4 h-4 text-white" />}
                    </span>
                    回数
                  </p>
                  <CountDial
                    value={recurringCount}
                    onChange={(c) => { setRecurMode('COUNT'); setRecurring(recurringType, c); }}
                  />
                </div>
                {/* 終了日で指定 */}
                <div
                  onClick={() => setRecurMode('UNTIL')}
                  className={clsx(
                    'rounded-2xl p-3 border-2 transition-all cursor-pointer',
                    recurMode === 'UNTIL' ? 'border-primary-400 bg-primary-50/60' : 'border-[#e1eaf3] opacity-60'
                  )}
                >
                  <p className="font-extrabold text-ink mb-2 flex items-center gap-2">
                    <span className={clsx(
                      'w-6 h-6 rounded-full border-2 flex items-center justify-center flex-shrink-0',
                      recurMode === 'UNTIL' ? 'border-primary-500 bg-primary-500' : 'border-gray-300 bg-white'
                    )}>
                      {recurMode === 'UNTIL' && <FiCheck className="w-4 h-4 text-white" />}
                    </span>
                    終わりの日
                  </p>
                  <input
                    type="date"
                    value={recurringEndDate ? format(recurringEndDate, 'yyyy-MM-dd') : ''}
                    min={format(new Date(), 'yyyy-MM-dd')}
                    max={format(addDays(new Date(), RESERVABLE_DAYS - 1), 'yyyy-MM-dd')}
                    onChange={(e) => {
                      setRecurMode('UNTIL');
                      setRecurringEndDate(e.target.value ? new Date(`${e.target.value}T00:00:00`) : null);
                    }}
                    className="field font-bold"
                  />
                </div>
                <p className="note">予約は{RESERVABLE_DAYS}日先まで。年間予約は運営へ相談</p>
                {dates.length > 0 && (
                  <p className="font-extrabold text-primary-700 text-center">
                    {dates.length}日分（{format(dates[0], 'M/d', { locale: ja })} 〜 {format(dates[dates.length - 1], 'M/d', { locale: ja })}）
                  </p>
                )}
              </div>
            )}
          </section>
        )}

        {/* 料金内訳（表示のみ） */}
        {priceInfo && (
          <section className="box p-4 animate-scale-in">
            <h3 className="sec-title">
              <span className="sec-num">¥</span>
              料金
            </h3>
            <div className="space-y-1">
              {!multiDateMode ? (
                priceInfo.breakdown.map((item, index) => (
                  <div key={index} className="flex justify-between text-[0.95rem] py-0.5">
                    <span className="text-ink-soft">{item.hour}:00 〜 {item.hour + 1}:00</span>
                    <span className="font-bold text-ink">¥{item.price.toLocaleString()}</span>
                  </div>
                ))
              ) : (
                dates.map((d, index) => {
                  const dayResult = location && facilityType && startTime
                    ? calculatePrice(location, facilityType, d, startTime, duration)
                    : null;
                  return (
                    <div key={index} className="flex justify-between text-[0.95rem] py-0.5">
                      <span className="text-ink-soft">{format(d, 'M/d(E)', { locale: ja })}</span>
                      <span className="font-bold text-ink">¥{(dayResult?.totalPrice || 0).toLocaleString()}</span>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        )}
      </main>

      {/* 固定フッター */}
      <div className="footer-bar">
        <div className="flex items-baseline justify-between mb-2 px-1">
          <span className="text-ink-soft font-bold text-[0.9rem]">
            合計{multiDateMode && dates.length > 1 ? `（${dates.length}日分）` : ''}
          </span>
          <span className="text-[1.6rem] font-extrabold text-primary-600 leading-none">
            ¥{(priceInfo?.totalPrice || 0).toLocaleString()}
          </span>
        </div>
        <Button fullWidth disabled={!canProceed} onClick={handleNext}>
          {canProceed ? '確認へ' : '日時をえらぶ'}
          {canProceed && <FiArrowRight className="w-5 h-5" />}
        </Button>
      </div>
    </div>
  );
};
