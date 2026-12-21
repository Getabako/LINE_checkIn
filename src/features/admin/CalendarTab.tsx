import React from 'react';
import { FiChevronLeft, FiChevronRight, FiPlus, FiTrash2, FiX } from 'react-icons/fi';
import { adminApi, Checkin, Event, LocationId, FacilityType } from '../../lib/api';
import { Loading } from '../../components/common/Loading';
import { getLocationName, LOCATION_FACILITIES } from '../../lib/locations';
import { calculatePrice, calculateEndTime, LOCATION_TIME_SLOTS, getAvailableDurations } from '../../lib/price';
import clsx from 'clsx';

type CheckinItem = Checkin & { displayName?: string; isInvoicePayment?: boolean; remoteLockFailed?: boolean; paymentId?: string | null };

const DAY_HEADERS = ['日', '月', '火', '水', '木', '金', '土'];

function pad(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function ymd(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function monthStart(year: number, month: number): Date {
  return new Date(year, month, 1);
}

function monthEnd(year: number, month: number): Date {
  return new Date(year, month + 1, 0);
}

/** カレンダーグリッド用: 月の1日から逆算した日曜始まりの日付配列（6週=42マス） */
function buildMonthGrid(year: number, month: number): Date[] {
  const first = monthStart(year, month);
  const startOffset = first.getDay(); // 0 (Sun) - 6 (Sat)
  const startDate = new Date(first);
  startDate.setDate(startDate.getDate() - startOffset);

  const cells: Date[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(startDate);
    d.setDate(startDate.getDate() + i);
    cells.push(d);
  }
  return cells;
}

interface CreateCheckinModalProps {
  defaultDate: string;
  onClose: () => void;
  onCreated: () => void;
}

const CreateCheckinModal: React.FC<CreateCheckinModalProps> = ({ defaultDate, onClose, onCreated }) => {
  const [location, setLocation] = React.useState<LocationId>('ASP');
  const [facilityType, setFacilityType] = React.useState<FacilityType>('GYM');
  const [date, setDate] = React.useState(defaultDate);
  const [startTime, setStartTime] = React.useState('10:00');
  const [duration, setDuration] = React.useState(1);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // 利用者選択（この人の予約として登録 → 相手のマイ予約に表示）
  const [userQuery, setUserQuery] = React.useState('');
  const [userResults, setUserResults] = React.useState<{ id: string; displayName: string; lineUserId: string }[]>([]);
  const [userLoading, setUserLoading] = React.useState(false);
  const [selectedUser, setSelectedUser] = React.useState<{ id: string; displayName: string } | null>(null);
  const [isInvoice, setIsInvoice] = React.useState(false);

  // 繰り返し登録（年度一括予約用）: 開始日から毎週/隔週で終了日まで登録
  const [repeatMode, setRepeatMode] = React.useState<'NONE' | 'WEEKLY' | 'BIWEEKLY'>('NONE');
  const fiscalYearEnd = React.useMemo(() => {
    const d = new Date(`${defaultDate}T00:00:00`);
    const year = d.getMonth() >= 3 ? d.getFullYear() + 1 : d.getFullYear();
    return `${year}-03-31`;
  }, [defaultDate]);
  const [repeatUntil, setRepeatUntil] = React.useState(fiscalYearEnd);
  // 開始日の曜日のほかに、同じ時刻で登録する曜日（例: 火曜開始で木曜も → [4]）
  const [extraWeekdays, setExtraWeekdays] = React.useState<number[]>([]);
  const baseWeekday = React.useMemo(() => new Date(`${date}T00:00:00`).getDay(), [date]);
  React.useEffect(() => {
    setExtraWeekdays((w) => w.filter((x) => x !== baseWeekday));
  }, [baseWeekday]);

  /** 開始日より後で、最初にその曜日になる日（YYYY-MM-DD） */
  const firstDateOfWeekday = (weekday: number): string => {
    const d = new Date(`${date}T00:00:00`);
    const diff = (weekday - d.getDay() + 7) % 7 || 7;
    d.setDate(d.getDate() + diff);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const countFrom = (start: string): number => {
    if (repeatMode === 'NONE') return 1;
    const step = repeatMode === 'BIWEEKLY' ? 14 : 7;
    const until = new Date(`${repeatUntil}T00:00:00`);
    const cursor = new Date(`${start}T00:00:00`);
    if (cursor > until) return 0;
    let count = 1;
    while (count < 60) {
      cursor.setDate(cursor.getDate() + step);
      if (cursor > until) break;
      count++;
    }
    return count;
  };

  // 繰り返し回数のプレビュー
  const repeatCount = React.useMemo(() => {
    if (repeatMode === 'NONE') return 1;
    return countFrom(date) + extraWeekdays.reduce((n, w) => n + countFrom(firstDateOfWeekday(w)), 0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repeatMode, repeatUntil, date, extraWeekdays]);

  // ユーザー検索（300msデバウンス）。選択済みのときは検索しない
  React.useEffect(() => {
    if (selectedUser) return;
    const q = userQuery.trim();
    const handle = setTimeout(() => {
      setUserLoading(true);
      adminApi.getUsers(q || undefined)
        .then(setUserResults)
        .catch(() => setUserResults([]))
        .finally(() => setUserLoading(false));
    }, 300);
    return () => clearTimeout(handle);
  }, [userQuery, selectedUser]);

  const availableFacilities = LOCATION_FACILITIES[location];
  const timeSlots = LOCATION_TIME_SLOTS[location];
  const availableDurations = getAvailableDurations(startTime);

  // 拠点変更時、facility を有効なものに自動調整
  React.useEffect(() => {
    if (!availableFacilities.some((f) => f.id === facilityType)) {
      setFacilityType(availableFacilities[0].id);
    }
  }, [location, availableFacilities, facilityType]);

  // 開始時刻変更で duration が無効になったら調整
  React.useEffect(() => {
    if (!availableDurations.includes(duration) && availableDurations.length > 0) {
      setDuration(availableDurations[0]);
    }
  }, [startTime, availableDurations, duration]);

  // 料金プレビュー
  const totalPrice = React.useMemo(() => {
    try {
      const d = new Date(date);
      return calculatePrice(location, facilityType, d, startTime, duration).totalPrice;
    } catch {
      return 0;
    }
  }, [location, facilityType, date, startTime, duration]);

  const handleSubmit = async () => {
    setIsSubmitting(true);
    setError(null);
    try {
      const result = await adminApi.createCheckin({
        location,
        facilityType,
        date,
        startTime,
        duration,
        totalPrice,
        userId: selectedUser?.id,
        displayName: selectedUser?.displayName,
        isInvoicePayment: isInvoice,
        ...(repeatMode !== 'NONE' ? { repeatEvery: repeatMode, repeatUntil } : {}),
      });
      // 曜日を複数えらんだときは、曜日ごとに同じ条件で続けて登録する（料金はその曜日で計算）
      if (repeatMode !== 'NONE') {
        for (const w of extraWeekdays) {
          const start = firstDateOfWeekday(w);
          if (countFrom(start) === 0) continue;
          let price = totalPrice;
          try { price = calculatePrice(location, facilityType, new Date(start), startTime, duration).totalPrice; } catch { /* 基本の料金のまま */ }
          const r = await adminApi.createCheckin({
            location, facilityType, date: start, startTime, duration, totalPrice: price,
            userId: selectedUser?.id, displayName: selectedUser?.displayName,
            isInvoicePayment: isInvoice, repeatEvery: repeatMode, repeatUntil,
          });
          result.createdCount = (result.createdCount || 0) + (r.createdCount || 0);
          result.skippedDates = [...(result.skippedDates || []), ...(r.skippedDates || [])];
          result.lockFailed = (result.lockFailed || 0) + (r.lockFailed || 0);
          result.pendingLocks = result.pendingLocks || r.pendingLocks;
        }
      }
      // 日程が多いと鍵（スマートロック）の登録が1回で終わらないので、残りを続けて登録する
      let lockFailed = result.lockFailed || 0;
      if (result.pendingLocks) {
        const rest = await adminApi.drainPendingLocks();
        lockFailed += rest.failed + rest.remaining;
      }
      if (repeatMode !== 'NONE' && result.createdCount !== undefined) {
        const skipped = result.skippedDates?.length
          ? `\n重複のためスキップ: ${result.skippedDates.join(', ')}`
          : '';
        alert(`${result.createdCount}件の予約を登録しました。\n解錠コードは日ごとに異なります（カレンダーの各予約、または利用者のマイ予約で確認できます）。${skipped}`);
      }
      if (lockFailed > 0) {
        alert(`予約は登録しましたが、${lockFailed}件でスマートロックへの鍵の登録に失敗しました。\n会員タブの「LaBOLA予約の取り込み」にある「鍵の登録をやり直す」から再実行できます。`);
      }
      onCreated();
      onClose();
    } catch (e) {
      const msg = e instanceof Error ? e.message : '予約作成に失敗しました';
      setError(msg);
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[90vh] overflow-y-auto">
        <div className="sticky top-0 bg-white flex items-center justify-between p-4 border-b border-gray-100">
          <h3 className="font-bold text-gray-900">予約を追加</h3>
          <button onClick={onClose} className="p-1 text-gray-400 hover:text-gray-600">
            <FiX className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          {/* 拠点 */}
          <div>
            <label className="text-xs font-semibold text-gray-600 block mb-1">拠点</label>
            <div className="grid grid-cols-2 gap-2">
              {(['ASP', 'YABASE'] as LocationId[]).map((loc) => (
                <button
                  key={loc}
                  onClick={() => setLocation(loc)}
                  className={clsx(
                    'py-2 rounded-lg text-sm font-semibold border-2',
                    location === loc
                      ? 'bg-primary-50 border-primary-500 text-primary-700'
                      : 'bg-white border-gray-200 text-gray-600',
                  )}
                >
                  {getLocationName(loc)}
                </button>
              ))}
            </div>
          </div>

          {/* 施設 */}
          <div>
            <label className="text-xs font-semibold text-gray-600 block mb-1">施設</label>
            <select
              value={facilityType}
              onChange={(e) => setFacilityType(e.target.value as FacilityType)}
              className="w-full px-3 py-2 rounded-lg border-2 border-gray-200 text-sm focus:border-primary-300 focus:outline-none"
            >
              {availableFacilities.map((f) => (
                <option key={f.id} value={f.id}>{f.name}</option>
              ))}
            </select>
          </div>

          {/* 日付 */}
          <div>
            <label className="text-xs font-semibold text-gray-600 block mb-1">日付</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border-2 border-gray-200 text-sm focus:border-primary-300 focus:outline-none"
            />
          </div>

          {/* 開始時刻 */}
          <div>
            <label className="text-xs font-semibold text-gray-600 block mb-1">開始時刻</label>
            <select
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border-2 border-gray-200 text-sm focus:border-primary-300 focus:outline-none"
            >
              {timeSlots.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>

          {/* 利用時間 */}
          <div>
            <label className="text-xs font-semibold text-gray-600 block mb-1">利用時間</label>
            <div className="grid grid-cols-4 gap-2">
              {availableDurations.map((h) => (
                <button
                  key={h}
                  onClick={() => setDuration(h)}
                  className={clsx(
                    'py-2 rounded-lg text-sm font-semibold border-2',
                    duration === h
                      ? 'bg-primary-50 border-primary-500 text-primary-700'
                      : 'bg-white border-gray-200 text-gray-600',
                  )}
                >
                  {h}h
                </button>
              ))}
            </div>
            <p className="text-xs text-gray-400 mt-1">
              {startTime}〜{calculateEndTime(startTime, duration)}
            </p>
          </div>

          {/* 利用者選択（この人の予約として登録・相手のマイ予約に表示） */}
          <div>
            <label className="text-xs font-semibold text-gray-600 block mb-1">
              利用者（この人の予約として登録され、相手のマイ予約に表示されます）
            </label>
            {selectedUser ? (
              <div className="flex items-center justify-between px-3 py-2 rounded-lg border-2 border-primary-300 bg-primary-50">
                <span className="text-sm font-semibold text-primary-800">{selectedUser.displayName || '(名前未設定)'}</span>
                <button
                  onClick={() => { setSelectedUser(null); setUserQuery(''); }}
                  className="text-xs text-primary-600 underline"
                >
                  変更
                </button>
              </div>
            ) : (
              <>
                <input
                  type="text"
                  value={userQuery}
                  onChange={(e) => setUserQuery(e.target.value)}
                  placeholder="名前で検索（空欄で一覧表示）"
                  className="w-full px-3 py-2 rounded-lg border-2 border-gray-200 text-sm focus:border-primary-300 focus:outline-none"
                />
                <div className="mt-1 max-h-40 overflow-y-auto border border-gray-100 rounded-lg divide-y divide-gray-50">
                  {userLoading && <p className="text-xs text-gray-400 p-2">検索中...</p>}
                  {!userLoading && userResults.length === 0 && (
                    <p className="text-xs text-gray-400 p-2">該当ユーザーがいません</p>
                  )}
                  {!userLoading && userResults.map((u) => (
                    <button
                      key={u.id}
                      onClick={() => setSelectedUser({ id: u.id, displayName: u.displayName })}
                      className="w-full text-left px-3 py-2 text-sm hover:bg-primary-50"
                    >
                      {u.displayName || '(名前未設定)'}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-gray-400 mt-1">未選択の場合は管理者名義で登録されます</p>
              </>
            )}
          </div>

          {/* 繰り返し登録（年度一括予約） */}
          <div>
            <label className="text-xs font-semibold text-gray-600 block mb-1">
              繰り返し登録（年度一括予約）
            </label>
            <div className="grid grid-cols-3 gap-2">
              {([['NONE', 'なし'], ['WEEKLY', '毎週'], ['BIWEEKLY', '隔週']] as const).map(([mode, label]) => (
                <button
                  key={mode}
                  onClick={() => setRepeatMode(mode)}
                  className={clsx(
                    'py-2 rounded-lg text-sm font-semibold border-2',
                    repeatMode === mode
                      ? 'bg-primary-50 border-primary-500 text-primary-700'
                      : 'bg-white border-gray-200 text-gray-600',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            {repeatMode !== 'NONE' && (
              <div className="mt-2 space-y-1">
                <label className="text-xs text-gray-500 block">終了日（この日まで同曜日・同時刻で登録）</label>
                <input
                  type="date"
                  value={repeatUntil}
                  onChange={(e) => setRepeatUntil(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border-2 border-gray-200 text-sm focus:border-primary-300 focus:outline-none"
                />
                <label className="text-xs text-gray-500 block pt-1">ほかの曜日も同じ時刻で登録（開始日の曜日は自動で入ります）</label>
                <div className="grid grid-cols-7 gap-1">
                  {['日', '月', '火', '水', '木', '金', '土'].map((label, w) => {
                    const isBase = w === baseWeekday;
                    const on = isBase || extraWeekdays.includes(w);
                    return (
                      <button
                        key={w}
                        type="button"
                        disabled={isBase}
                        onClick={() => setExtraWeekdays((cur) => (cur.includes(w) ? cur.filter((x) => x !== w) : [...cur, w].sort()))}
                        className={clsx(
                          'min-h-[44px] rounded-lg text-sm font-bold border-2',
                          on ? 'bg-primary-500 border-primary-500 text-white' : 'bg-white border-gray-200 text-gray-600',
                          isBase && 'opacity-80',
                        )}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-primary-700 font-semibold">
                  合計 {repeatCount} 回の予約を一括登録します（1つの曜日につき上限60回）
                </p>
                <p className="text-[10px] text-gray-400">
                  既に予約が入っている日は自動でスキップされます。年度一括は4/1〜翌3/31、年度途中は開始日〜3/31で登録してください。
                </p>
              </div>
            )}
          </div>

          {/* 請求書払い（後日請求・定期利用者向け） */}
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={isInvoice}
              onChange={(e) => setIsInvoice(e.target.checked)}
              className="w-4 h-4 accent-primary-500"
            />
            <span className="text-sm text-gray-700">請求書払い（後日請求・定期利用者向け）</span>
          </label>

          {/* 料金 */}
          <div className="p-3 bg-gradient-to-r from-sky-50 to-primary-50 rounded-lg border border-primary-100">
            <div className="flex justify-between items-center">
              <span className="text-sm text-gray-600">{repeatMode !== 'NONE' ? '料金（1回あたり）' : '料金'}</span>
              <span className="text-xl font-bold text-primary-700">¥{totalPrice.toLocaleString()}</span>
            </div>
            {repeatMode !== 'NONE' && (
              <p className="text-[11px] text-gray-500 text-right mt-0.5">
                {repeatCount}回合計 ¥{(totalPrice * repeatCount).toLocaleString()}
              </p>
            )}
          </div>

          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg">
              <p className="text-sm text-red-700">{error}</p>
            </div>
          )}
        </div>

        <div className="sticky bottom-0 bg-white p-4 border-t border-gray-100 flex gap-2">
          <button
            onClick={onClose}
            className="flex-1 py-2.5 rounded-lg border-2 border-gray-200 text-gray-600 font-semibold text-sm"
          >
            キャンセル
          </button>
          <button
            onClick={handleSubmit}
            disabled={isSubmitting}
            className="flex-1 py-2.5 rounded-lg bg-gradient-to-r from-primary-500 to-primary-400 text-white font-semibold text-sm disabled:opacity-50"
          >
            {isSubmitting ? '作成中...' : '予約を登録'}
          </button>
        </div>
      </div>
    </div>
  );
};

// ================== メインコンポーネント ==================
export const CalendarTab: React.FC = () => {
  const today = new Date();
  const [year, setYear] = React.useState(today.getFullYear());
  const [month, setMonth] = React.useState(today.getMonth()); // 0-indexed
  const [selectedDate, setSelectedDate] = React.useState<string | null>(null);

  const [checkins, setCheckins] = React.useState<CheckinItem[]>([]);
  const [events, setEvents] = React.useState<Event[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [showCreateModal, setShowCreateModal] = React.useState(false);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);

  const mStart = monthStart(year, month);
  const mEnd = monthEnd(year, month);
  const grid = buildMonthGrid(year, month);

  const loadData = React.useCallback(() => {
    setIsLoading(true);
    const from = ymd(mStart);
    const to = ymd(mEnd);
    Promise.all([
      adminApi.getCheckins({ from, to }).catch((e) => { console.error('getCheckins failed', e); return []; }),
      adminApi.getEvents().catch((e) => { console.error('getEvents failed', e); return []; }),
    ])
      .then(([c, e]) => {
        setCheckins(c);
        setEvents(e);
      })
      .finally(() => setIsLoading(false));
  }, [mStart, mEnd]);

  React.useEffect(() => {
    setSelectedDate(null);
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year, month]);

  const handleDelete = async (id: string) => {
    if (!window.confirm('この予約を削除しますか？')) return;
    setDeletingId(id);
    try {
      await adminApi.deleteCheckin(id);
      setCheckins((prev) => prev.filter((c) => c.id !== id));
    } catch (e) {
      alert(e instanceof Error ? e.message : '削除に失敗しました');
    } finally {
      setDeletingId(null);
    }
  };

  /** 日付ごとのアイテム集約 */
  const itemsByDate = React.useMemo(() => {
    const map = new Map<string, { checkins: CheckinItem[]; events: Event[] }>();
    const ensure = (key: string) => {
      if (!map.has(key)) map.set(key, { checkins: [], events: [] });
      return map.get(key)!;
    };

    for (const c of checkins) {
      if (c.date) ensure(c.date).checkins.push(c);
    }
    for (const e of events) {
      if (e.date && e.isActive) ensure(e.date).events.push(e);
    }
    return map;
  }, [checkins, events, year, month]);

  const handlePrev = () => {
    if (month === 0) {
      setYear(year - 1);
      setMonth(11);
    } else {
      setMonth(month - 1);
    }
  };

  const handleNext = () => {
    if (month === 11) {
      setYear(year + 1);
      setMonth(0);
    } else {
      setMonth(month + 1);
    }
  };

  const handleToday = () => {
    setYear(today.getFullYear());
    setMonth(today.getMonth());
    setSelectedDate(ymd(today));
  };

  const todayStr = ymd(today);
  const selected = selectedDate ? itemsByDate.get(selectedDate) : null;

  return (
    <div className="space-y-4">
      {/* ヘッダー（月切替） */}
      <div className="flex items-center justify-between bg-white rounded-2xl shadow-card border border-gray-100 p-3">
        <button onClick={handlePrev} className="p-2 text-gray-500 hover:text-primary-600">
          <FiChevronLeft className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-3">
          <span className="font-bold text-gray-900 text-lg">{year}年{month + 1}月</span>
          <button
            onClick={handleToday}
            className="px-3 py-1 text-xs rounded-full bg-primary-50 text-primary-700 font-semibold hover:bg-primary-100"
          >
            今日
          </button>
        </div>
        <button onClick={handleNext} className="p-2 text-gray-500 hover:text-primary-600">
          <FiChevronRight className="w-5 h-5" />
        </button>
      </div>

      {/* 凡例 + 追加ボタン */}
      <div className="flex justify-between items-center">
        <div className="flex gap-3 text-xs">
          <span className="flex items-center gap-1">
            <span className="w-3 h-3 rounded bg-blue-400" />予約
          </span>
          <span className="flex items-center gap-1">
            <span className="w-3 h-3 rounded bg-orange-400" />イベント
          </span>
        </div>
        <button
          onClick={() => setShowCreateModal(true)}
          className="flex items-center gap-1 px-3 py-1.5 rounded-full bg-gradient-to-r from-primary-500 to-primary-400 text-white text-xs font-semibold shadow-sm"
        >
          <FiPlus className="w-3.5 h-3.5" />
          予約を追加
        </button>
      </div>

      {/* カレンダー本体 */}
      <div className="bg-white rounded-2xl shadow-card border border-gray-100 overflow-hidden">
        {/* 曜日ヘッダー */}
        <div className="grid grid-cols-7 text-center text-xs font-bold bg-gray-50 border-b border-gray-100">
          {DAY_HEADERS.map((d, i) => (
            <div
              key={d}
              className={clsx(
                'py-2',
                i === 0 && 'text-red-500',
                i === 6 && 'text-blue-500',
                i !== 0 && i !== 6 && 'text-gray-600',
              )}
            >
              {d}
            </div>
          ))}
        </div>

        {/* マス */}
        {isLoading ? (
          <div className="py-10"><Loading text="読み込み中..." /></div>
        ) : (
          <div className="grid grid-cols-7">
            {grid.map((date, idx) => {
              const dateStr = ymd(date);
              const isCurrentMonth = date.getMonth() === month;
              const isToday = dateStr === todayStr;
              const isSelected = dateStr === selectedDate;
              const items = itemsByDate.get(dateStr);
              const cCount = items?.checkins.length || 0;
              const eCount = items?.events.length || 0;
              const hasItems = cCount + eCount > 0;

              return (
                <button
                  key={idx}
                  onClick={() => setSelectedDate(dateStr)}
                  className={clsx(
                    'relative min-h-[60px] border-r border-b border-gray-100 p-1 text-left transition-colors',
                    !isCurrentMonth && 'bg-gray-50 text-gray-300',
                    isCurrentMonth && 'text-gray-700 hover:bg-primary-50',
                    isSelected && 'ring-2 ring-primary-500 ring-inset',
                  )}
                >
                  <div
                    className={clsx(
                      'text-xs font-semibold',
                      isToday && 'inline-flex items-center justify-center w-5 h-5 rounded-full bg-primary-500 text-white',
                      !isToday && date.getDay() === 0 && isCurrentMonth && 'text-red-500',
                      !isToday && date.getDay() === 6 && isCurrentMonth && 'text-blue-500',
                    )}
                  >
                    {date.getDate()}
                  </div>
                  {hasItems && (
                    <div className="mt-0.5 space-y-0.5">
                      {cCount > 0 && (
                        <div className="text-[10px] px-1 rounded bg-blue-100 text-blue-700 truncate">
                          予約{cCount}
                        </div>
                      )}
                      {eCount > 0 && (
                        <div className="text-[10px] px-1 rounded bg-orange-100 text-orange-700 truncate">
                          イベ{eCount}
                        </div>
                      )}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 選択日の詳細 */}
      {selectedDate && (
        <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-4 space-y-3">
          <div className="flex justify-between items-center">
            <h3 className="font-bold text-gray-900 flex items-center gap-2">
              <span className="w-1 h-5 bg-gradient-to-b from-primary-500 to-primary-300 rounded-full" />
              {selectedDate} の予定
            </h3>
            <button
              onClick={() => setShowCreateModal(true)}
              className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-primary-50 text-primary-700 text-xs font-semibold hover:bg-primary-100"
            >
              <FiPlus className="w-3 h-3" />
              この日に追加
            </button>
          </div>

          {(!selected || (selected.checkins.length === 0 && selected.events.length === 0)) && (
            <p className="text-center text-gray-400 py-4 text-sm">この日は予定がありません</p>
          )}

          {selected && selected.checkins.length > 0 && (
            <div>
              <p className="text-xs font-bold text-blue-600 mb-1">予約 ({selected.checkins.length}件)</p>
              <div className="space-y-1">
                {selected.checkins.map((c) => (
                  <div key={c.id} className="text-sm bg-blue-50 rounded-lg p-2 border border-blue-100">
                    <div className="flex justify-between items-start gap-2">
                      <div className="flex-1">
                        <div className="font-semibold text-blue-800">
                          {c.startTime}〜 {getLocationName((c.location || 'ASP') as LocationId)} / {c.facilityType}
                        </div>
                        <div className="text-xs text-gray-600 mt-0.5">
                          {c.displayName || ''} ({c.duration}h) · {c.isInvoicePayment ? '請求書払い' : c.status === 'PENDING' ? '未決済' : '決済済'}
                          {c.pinCode && <span className="ml-2 font-mono">PIN: {c.pinCode}</span>}
                          {c.remoteLockFailed && <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-xs font-bold text-red-700">鍵登録失敗・要手動</span>}
                        </div>
                      </div>
                      <button
                        onClick={() => handleDelete(c.id)}
                        disabled={deletingId === c.id}
                        className="p-1.5 text-red-400 hover:text-red-600 hover:bg-red-50 rounded-lg disabled:opacity-40"
                        title="削除"
                      >
                        <FiTrash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {selected && selected.events.length > 0 && (
            <div>
              <p className="text-xs font-bold text-orange-600 mb-1">イベント ({selected.events.length}件)</p>
              <div className="space-y-1">
                {selected.events.map((e) => (
                  <div key={e.id} className="text-sm bg-orange-50 rounded-lg p-2 border border-orange-100">
                    <div className="font-semibold text-orange-800">{e.title}</div>
                    <div className="text-xs text-gray-600">
                      {e.startTime}〜{e.endTime} / {getLocationName(e.location)} / {e.currentCount}/{e.capacity}名
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

        </div>
      )}

      {/* 予約作成モーダル */}
      {showCreateModal && (
        <CreateCheckinModal
          defaultDate={selectedDate || ymd(today)}
          onClose={() => setShowCreateModal(false)}
          onCreated={loadData}
        />
      )}
    </div>
  );
};
