import React from 'react';
import { format } from 'date-fns';
import { ja } from 'date-fns/locale';
import { FiCalendar, FiBarChart2, FiPlus, FiTrash2, FiGrid, FiDownload, FiBell, FiUser, FiSearch, FiTag, FiMapPin, FiDollarSign, FiKey, FiShield, FiCopy } from 'react-icons/fi';
import { useNavigate } from 'react-router-dom';
import { Header } from '../../components/common/Header';
import { useUserStore } from '../../stores/userStore';
import { Button } from '../../components/common/Button';
import { Loading } from '../../components/common/Loading';
import { adminApi, Event, SalesData, OtherSale, Announcement, AnnouncementPriority, MemberType, UserMembership, DiscountType, Coupon, LocationId, NotificationTemplates, FacilityProfiles, PriceTable, AdminUser, AdminMember, StaffAccess, StaffAccessKind, StaffDoor, Weekday } from '../../lib/api';
import { isHoliday as isJpHoliday } from '@holiday-jp/holiday_jp';
import { getLocationName, getFacilityName, LOCATIONS, LOCATION_FACILITIES } from '../../lib/locations';
import { buildKintoneCsv, encodeShiftJis } from './kintoneCsv';
import { buildGeneralDetail, buildRecurringDetail, buildMonthlySummary, buildPaymentDetail, buildPrepaidList, OTHER_SALE_CATEGORIES, OTHER_SALE_PAY_METHODS, KeiriCheckin } from './keiriCsv';
import { CalendarTab } from './CalendarTab';
import { LaboraReservationImport, LinkLineAccountModal } from './LaboraReservationImport';
import clsx from 'clsx';

// CSVダウンロードヘルパー
const downloadCsv = (filename: string, rows: (string | number)[][], encoding: 'utf8' | 'sjis' = 'utf8') => {
  const escape = (v: string | number) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = rows.map((r) => r.map(escape).join(',')).join('\r\n');
  // Excel互換のためBOM付き
  const blob =
    encoding === 'sjis'
      ? new Blob([encodeShiftJis(csv + '\r\n')], { type: 'text/csv;charset=shift_jis;' })
      : new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

type Tab = 'calendar' | 'events' | 'sales' | 'announcements' | 'members' | 'coupons' | 'notifications' | 'facilities' | 'pricing' | 'staff' | 'admins';

const DISCOUNT_TYPE_LABEL: Record<DiscountType, string> = {
  NONE: '割引なし',
  PERCENTAGE: '％割引',
  FIXED_PER_HOUR: '時間あたり定額OFF',
  FREE: '無料',
};

const fmtDisc = (t: string | undefined, v: number | undefined): string => {
  if (!t || t === 'NONE') return '通常';
  if (t === 'FREE') return '無料';
  if (t === 'PERCENTAGE') return `${v || 0}%OFF`;
  if (t === 'FIXED_PER_HOUR') return `¥${(v || 0).toLocaleString()}/h OFF`;
  return '';
};

const formatDiscount = (m: MemberType): string => {
  if (m.gymDiscountType || m.trainingDiscountType || m.monthlyCoversTraining) {
    const g = fmtDisc(m.gymDiscountType, m.gymDiscountValue);
    const t = m.monthlyCoversTraining ? '月額契約中無料' : fmtDisc(m.trainingDiscountType, m.trainingDiscountValue);
    if (m.sharedDiscountType) return `体育館 ${g} / ジム貸切 ${t} / ジム相席 ${fmtDisc(m.sharedDiscountType, m.sharedDiscountValue)}`;
    return `体育館 ${g} / ジム ${t}`;
  }
  const t = m.discountType || 'NONE';
  return fmtDisc(t, m.discountValue);
};

const PRIORITY_LABEL: Record<AnnouncementPriority, string> = {
  info: 'お知らせ',
  warning: '注意',
  critical: '重要',
};

const PRIORITY_STYLE: Record<AnnouncementPriority, string> = {
  info: 'bg-sky-50 text-sky-700 border-sky-200',
  warning: 'bg-amber-50 text-amber-700 border-amber-200',
  critical: 'bg-red-50 text-red-700 border-red-200',
};

// ============ イベント管理タブ ============
const EventsTab: React.FC = () => {
  const [events, setEvents] = React.useState<Event[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [showForm, setShowForm] = React.useState(false);
  const [form, setForm] = React.useState({
    title: '', description: '', location: 'ASP', facilityType: 'GYM',
    date: '', startTime: '10:00', endTime: '12:00', capacity: 20, price: 0,
  });

  const loadEvents = () => {
    adminApi.getEvents()
      .then(setEvents)
      .catch(console.error)
      .finally(() => setIsLoading(false));
  };

  React.useEffect(loadEvents, []);

  const handleCreate = async () => {
    try {
      await adminApi.createEvent(form as unknown as Partial<Event>);
      setShowForm(false);
      setForm({ title: '', description: '', location: 'ASP', facilityType: 'GYM', date: '', startTime: '10:00', endTime: '12:00', capacity: 20, price: 0 });
      loadEvents();
    } catch (e) {
      console.error(e);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('削除しますか？')) return;
    await adminApi.deleteEvent(id);
    loadEvents();
  };

  if (isLoading) return <Loading text="読み込み中..." />;

  return (
    <div className="space-y-4">
      <Button onClick={() => setShowForm(!showForm)}>
        <FiPlus className="w-4 h-4" /> {showForm ? '閉じる' : 'イベント作成'}
      </Button>

      {showForm && (
        <div className="bg-white p-5 rounded-2xl shadow-card border border-gray-100 space-y-3">
          <input
            placeholder="タイトル" value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            className="w-full px-3 py-2 border rounded-lg text-sm"
          />
          <textarea
            placeholder="説明" value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="w-full px-3 py-2 border rounded-lg text-sm" rows={2}
          />
          <div className="grid grid-cols-2 gap-2">
            <select value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} className="px-3 py-2 border rounded-lg text-sm">
              <option value="ASP">ASP</option>
              <option value="YABASE">やばせ</option>
            </select>
            <select value={form.facilityType} onChange={(e) => setForm({ ...form, facilityType: e.target.value })} className="px-3 py-2 border rounded-lg text-sm">
              <option value="GYM">体育館</option>
              <option value="TRAINING_PRIVATE">トレーニング(貸切)</option>
              <option value="TRAINING_SHARED">トレーニング(相席)</option>
            </select>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className="px-3 py-2 border rounded-lg text-sm" />
            <input type="time" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} className="px-3 py-2 border rounded-lg text-sm" />
            <input type="time" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} className="px-3 py-2 border rounded-lg text-sm" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs text-gray-500">定員</label>
              <input type="number" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: Number(e.target.value) })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </div>
            <div>
              <label className="text-xs text-gray-500">参加費(円)</label>
              <input type="number" value={form.price} onChange={(e) => setForm({ ...form, price: Number(e.target.value) })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </div>
          </div>
          <Button fullWidth onClick={handleCreate} disabled={!form.title || !form.date}>作成</Button>
        </div>
      )}

      {events.length === 0 && !showForm && (
        <p className="text-center text-gray-400 py-8">イベントがありません</p>
      )}

      {events.map((event) => (
        <div key={event.id} className="bg-white p-4 rounded-2xl shadow-card border border-gray-100">
          <div className="flex items-start justify-between">
            <div>
              <h3 className="font-bold text-gray-900">{event.title}</h3>
              <p className="text-sm text-gray-500 mt-1">
                {format(new Date(event.date), 'yyyy/M/d(E)', { locale: ja })} {event.startTime}〜{event.endTime}
              </p>
              <p className="text-sm text-gray-500">{event.currentCount}/{event.capacity}名 / ¥{event.price.toLocaleString()}</p>
            </div>
            <button onClick={() => handleDelete(event.id)} className="p-2 text-red-400 hover:text-red-600">
              <FiTrash2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
};

// ============ 売上集計タブ (Phase 4) ============
const SalesTab: React.FC = () => {
  const [salesData, setSalesData] = React.useState<SalesData | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [period, setPeriod] = React.useState<'daily' | 'monthly'>('daily');
  const [groupBy, setGroupBy] = React.useState<string>('');
  const [isDownloading, setIsDownloading] = React.useState(false);
  // 期間：デフォルトは当月
  const today = new Date();
  const defaultFrom = format(new Date(today.getFullYear(), today.getMonth(), 1), 'yyyy-MM-dd');
  const defaultTo = format(new Date(today.getFullYear(), today.getMonth() + 1, 0), 'yyyy-MM-dd');
  const [from, setFrom] = React.useState(defaultFrom);
  const [to, setTo] = React.useState(defaultTo);

  const load = React.useCallback(() => {
    setIsLoading(true);
    const params: Record<string, string> = { period, from, to };
    if (groupBy) params.groupBy = groupBy;
    adminApi.getSales(params)
      .then(setSalesData)
      .catch(console.error)
      .finally(() => setIsLoading(false));
  }, [period, groupBy, from, to]);

  React.useEffect(load, [load]);

  // 集計CSVダウンロード（現在表示中のサマリ）
  const handleSummaryCsv = () => {
    if (!salesData) return;
    const groupLabel =
      groupBy === 'location' ? '拠点' :
      groupBy === 'facility' ? '拠点_施設' :
      period === 'monthly' ? '年月' : '日付';
    const rows: (string | number)[][] = [
      [groupLabel, '件数', '売上(円)'],
      ...Object.entries(salesData.sales)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, v]) => [key, v.count, v.total]),
      ['合計', salesData.totalCount, salesData.totalAmount],
    ];
    downloadCsv(`売上集計_${from}_${to}.csv`, rows);
  };

  // 詳細CSVダウンロード（個別予約一覧）
  // 時間帯区分: 平日昼 / 平日夜 / 土日祝（夜間=17:00以降開始。料金表・経理用CSVと同じ境界）
  const classifySlot = (dateStr: string, startTime: string): string => {
    const d = new Date(dateStr);
    const dow = d.getDay();
    if (dow === 0 || dow === 6 || isJpHoliday(d)) return '土日祝';
    const hour = parseInt(startTime.split(':')[0], 10);
    return hour >= 17 ? '平日夜' : '平日昼';
  };
  const handleDetailCsv = async () => {
    setIsDownloading(true);
    try {
      const [checkins, otherSales] = await Promise.all([
        adminApi.getCheckins({ from, to, withCancelled: true }),
        adminApi.getOtherSales({ from, to }),
      ]);
      // 売上に数えるもの: 予約完了と、キャンセル料をいただいたキャンセル（売上タブ・RPA用CSVと同じ）
      const isCancelFee = (c: (typeof checkins)[number]) => c.status === 'CANCELLED' && (c.cancelFee ?? 0) > 0;
      const paid = checkins.filter((c) => c.status === 'PAID' || isCancelFee(c));
      const rows: (string | number)[][] = [
        [
          '予約ID', '日付', '開始時刻', '時間(h)',
          '拠点', '施設', '利用者',
          '利用区分', '会員区分(団体名)',
          '時間帯区分',
          '元金額(税込)', '会員割引', 'クーポン割引',
          '請求額(税込)', '請求額(税抜)',
          'ステータス', '作成日時',
        ],
        ...paid.map((c) => {
          const isMember = !!c.memberTypeName;
          const total = isCancelFee(c) ? c.cancelFee || 0 : c.totalPrice || 0;
          const ex = Math.round(total / 1.1); // 経理用CSV・RPA用CSVと同じ四捨五入
          return [
            c.id,
            c.date,
            c.startTime,
            c.duration,
            getLocationName(c.location),
            getFacilityName(c.location, c.facilityType),
            c.displayName || '',
            isMember ? '定期' : '一般',
            c.memberTypeName || '',
            classifySlot(c.date, c.startTime),
            c.originalPrice ?? total,
            c.memberDiscount ?? 0,
            c.couponDiscount ?? 0,
            total,
            ex,
            isCancelFee(c) ? 'CANCELLED（キャンセル料）' : c.status,
            c.createdAt || '',
          ];
        }),
        // その他の売上（イベント参加費・登録料など）。利用区分に種別、利用者にメモが入る
        ...otherSales.map((o) => [
          o.id,
          o.date,
          '',
          '',
          getLocationName(o.location),
          '',
          o.memo || '',
          OTHER_SALE_CATEGORIES[o.category] || o.category,
          '',
          '',
          o.amount,
          0,
          0,
          o.amount,
          Math.round(o.amount / 1.1),
          o.payMethod || '',
          '',
        ]),
      ];
      downloadCsv(`売上詳細_${from}_${to}.csv`, rows);
    } catch (e) {
      console.error(e);
      alert('CSVのダウンロードに失敗しました');
    } finally {
      setIsDownloading(false);
    }
  };

  // 経理用CSV（先方フォーマット：一般明細／定期明細／月次サマリー）
  const [keiriBusy, setKeiriBusy] = React.useState<string>('');
  // 経理用CSVは「集計期間の開始日の月」の 1 か月分を出す。
  // 入金予定明細には「今月決済して、来月以降に利用する予約」も入るので、予約は 1 年先の利用日まで読む
  const loadKeiriData = async () => {
    const [y, m] = from.split('-').map(Number);
    const first = `${y}-${String(m).padStart(2, '0')}-01`;
    const until = `${y + 1}-${String(m).padStart(2, '0')}-28`;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const last = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    const [checkins, otherSales] = await Promise.all([
      adminApi.getCheckins({ from: first, to: until, withCancelled: true }) as Promise<KeiriCheckin[]>,
      adminApi.getOtherSales({ from: first, to: last }),
    ]);
    return { checkins, otherSales, first };
  };
  const handleKeiriCsv = async (
    kind: 'general' | 'recurring' | 'payment' | 'summary' | 'prepaid',
    loc?: LocationId
  ) => {
    const key = `${kind}_${loc || ''}`;
    setKeiriBusy(key);
    try {
      const { checkins, otherSales, first } = await loadKeiriData();
      const file =
        kind === 'general'
          ? buildGeneralDetail(checkins, loc!, first, otherSales)
          : kind === 'prepaid'
          ? buildPrepaidList(checkins, first)
          : kind === 'recurring'
          ? buildRecurringDetail(checkins, loc!, first)
          : kind === 'payment'
          ? buildPaymentDetail(checkins, otherSales, loc!, first)
          : buildMonthlySummary(checkins, first, otherSales);
      downloadCsv(file.filename, file.rows);
    } catch (e) {
      console.error(e);
      alert('経理用CSVの生成に失敗しました');
    } finally {
      setKeiriBusy('');
    }
  };

  // kintone の受注に取り込む CSV（Shift-JIS）。確認が要る点は画面に残す
  const [kintoneWarnings, setKintoneWarnings] = React.useState<string[]>([]);
  React.useEffect(() => setKintoneWarnings([]), [from]);
  const handleKintoneCsv = async () => {
    setKeiriBusy('kintone_');
    setKintoneWarnings([]);
    try {
      const { checkins, otherSales, first } = await loadKeiriData();
      const file = buildKintoneCsv(checkins, otherSales, first);
      setKintoneWarnings(file.warnings);
      if (file.pending.length > 0) {
        alert(`kintone の得意先コードが未定のため、まだ CSV を作れません。\n\n${file.pending.join('\n')}\n\nコードが届いたら設定します。`);
        return;
      }
      if (file.rows.length <= 1) {
        alert('この月に取り込む受注はありません');
        return;
      }
      downloadCsv(file.filename, file.rows, 'sjis');
    } catch (e) {
      console.error(e);
      alert('kintone用CSVの生成に失敗しました');
    } finally {
      setKeiriBusy('');
    }
  };

  // 経理用CSV 一括出力（一般×2拠点＋定期×2拠点＋月次サマリーを1ファイルに統合）
  const handleKeiriCsvAll = async () => {
    setKeiriBusy('all_');
    try {
      const { checkins, otherSales, first } = await loadKeiriData();
      // 集計表と同じ並び: 月次サマリー → やばせ（一般・定期・入金予定）→ ASP（一般・定期・入金予定）
      const sections: { title: string; rows: (string | number)[][] }[] = [];
      sections.push({ title: '【月次サマリー】', rows: buildMonthlySummary(checkins, first, otherSales).rows });
      for (const loc of ['YABASE', 'ASP'] as LocationId[]) {
        sections.push({ title: `【${getLocationName(loc)} 一般利用明細】`, rows: buildGeneralDetail(checkins, loc, first, otherSales).rows });
        sections.push({ title: `【${getLocationName(loc)} 定期利用明細】`, rows: buildRecurringDetail(checkins, loc, first).rows });
        sections.push({ title: `【${getLocationName(loc)} 入金予定明細】`, rows: buildPaymentDetail(checkins, otherSales, loc, first).rows });
      }
      sections.push({ title: '【決済済み・未利用（前受金）】', rows: buildPrepaidList(checkins, first).rows });

      const combined: (string | number)[][] = [];
      sections.forEach((s, i) => {
        if (i > 0) combined.push([]);
        combined.push([s.title]);
        combined.push(...s.rows);
      });
      downloadCsv(`経理用CSV一括_${first.slice(0, 7)}.csv`, combined);
    } catch (e) {
      console.error(e);
      alert('経理用CSVの生成に失敗しました');
    } finally {
      setKeiriBusy('');
    }
  };

  const entries = salesData
    ? Object.entries(salesData.sales).sort(([a], [b]) => a.localeCompare(b))
    : [];
  const maxTotal = Math.max(...entries.map(([, v]) => v.total), 1);

  return (
    <div className="space-y-4">
      {/* 期間指定 */}
      <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-4">
        <p className="text-xs font-semibold text-gray-500 mb-2">集計期間</p>
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="flex-1 px-3 py-2 border rounded-lg text-sm"
          />
          <span className="text-gray-400 text-sm">〜</span>
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="flex-1 px-3 py-2 border rounded-lg text-sm"
          />
        </div>
      </div>

      {/* フィルタ */}
      <div className="flex gap-2">
        <button
          onClick={() => { setPeriod('daily'); setGroupBy(''); }}
          className={clsx('flex-1 py-2 rounded-lg border-2 text-sm font-semibold', period === 'daily' && !groupBy ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-gray-200 text-gray-500')}
        >日別</button>
        <button
          onClick={() => { setPeriod('monthly'); setGroupBy(''); }}
          className={clsx('flex-1 py-2 rounded-lg border-2 text-sm font-semibold', period === 'monthly' && !groupBy ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-gray-200 text-gray-500')}
        >月別</button>
        <button
          onClick={() => { setPeriod('daily'); setGroupBy('location'); }}
          className={clsx('flex-1 py-2 rounded-lg border-2 text-sm font-semibold', groupBy === 'location' ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-gray-200 text-gray-500')}
        >拠点別</button>
      </div>

      {isLoading ? (
        <Loading text="集計中..." />
      ) : !salesData ? (
        <p className="text-center text-gray-400 py-8">データがありません</p>
      ) : (
        <>
          {/* サマリ */}
          <div className="bg-gradient-to-r from-primary-500 to-primary-400 rounded-2xl p-5 text-white">
            <p className="text-primary-100 text-sm">合計売上</p>
            <p className="text-3xl font-bold mt-1">¥{salesData.totalAmount.toLocaleString()}</p>
            <p className="text-primary-200 text-sm mt-1">{salesData.totalCount}件</p>
            {!!salesData.otherCount && (
              <p className="text-primary-100 text-sm mt-1">
                うち その他の売上 ¥{(salesData.otherAmount || 0).toLocaleString()}（{salesData.otherCount}件）
              </p>
            )}
          </div>

          {/* CSVダウンロード */}
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={handleSummaryCsv}
              disabled={entries.length === 0}
              className="flex items-center justify-center gap-2 py-2.5 rounded-lg bg-white border-2 border-primary-500 text-primary-700 text-sm font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <FiDownload className="w-4 h-4" /> 集計CSV
            </button>
            <button
              onClick={handleDetailCsv}
              disabled={isDownloading}
              className="flex items-center justify-center gap-2 py-2.5 rounded-lg bg-primary-500 text-white text-sm font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <FiDownload className="w-4 h-4" /> {isDownloading ? '取得中...' : '詳細CSV'}
            </button>
          </div>

          {/* 経理用CSV（先方フォーマット） */}
          <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-4 space-y-3">
            <div>
              <p className="text-sm font-bold text-gray-900">経理用CSV（先方フォーマット）</p>
              <p className="text-xs text-gray-500 mt-1">
                集計期間の開始日の月（{from.slice(0, 7).replace('-', '年')}月）の 1 か月分を、売上集計表と同じ形で出力します。
              </p>
            </div>
            <div className="space-y-2">
              {(['ASP', 'YABASE'] as LocationId[]).map((loc) => (
                <div key={loc} className="border border-gray-100 rounded-xl p-3">
                  <p className="text-xs font-semibold text-gray-700 mb-2">{getLocationName(loc)}</p>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      onClick={() => handleKeiriCsv('general', loc)}
                      disabled={!!keiriBusy}
                      className="flex items-center justify-center gap-1.5 py-2 rounded-lg bg-white border-2 border-primary-500 text-primary-700 text-xs font-semibold disabled:opacity-40"
                    >
                      <FiDownload className="w-3.5 h-3.5" />
                      {keiriBusy === `general_${loc}` ? '生成中...' : '一般明細'}
                    </button>
                    <button
                      onClick={() => handleKeiriCsv('recurring', loc)}
                      disabled={!!keiriBusy}
                      className="flex items-center justify-center gap-1.5 py-2 rounded-lg bg-white border-2 border-primary-500 text-primary-700 text-xs font-semibold disabled:opacity-40"
                    >
                      <FiDownload className="w-3.5 h-3.5" />
                      {keiriBusy === `recurring_${loc}` ? '生成中...' : '定期明細'}
                    </button>
                    <button
                      onClick={() => handleKeiriCsv('payment', loc)}
                      disabled={!!keiriBusy}
                      className="flex items-center justify-center gap-1.5 py-2 rounded-lg bg-white border-2 border-primary-500 text-primary-700 text-xs font-semibold disabled:opacity-40"
                    >
                      <FiDownload className="w-3.5 h-3.5" />
                      {keiriBusy === `payment_${loc}` ? '生成中...' : '入金予定'}
                    </button>
                  </div>
                </div>
              ))}
              <button
                onClick={() => handleKeiriCsv('summary')}
                disabled={!!keiriBusy}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-primary-500 text-white text-sm font-semibold disabled:opacity-40"
              >
                <FiDownload className="w-4 h-4" />
                {keiriBusy === 'summary_' ? '生成中...' : '月次サマリー'}
              </button>
              <button
                onClick={() => handleKeiriCsv('prepaid')}
                disabled={!!keiriBusy}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-white border-2 border-primary-500 text-primary-700 text-sm font-semibold disabled:opacity-40"
              >
                <FiDownload className="w-4 h-4" />
                {keiriBusy === 'prepaid_' ? '生成中...' : '決済済み・未利用（月末）'}
              </button>
              <button
                onClick={handleKeiriCsvAll}
                disabled={!!keiriBusy}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-gray-800 text-white text-sm font-semibold disabled:opacity-40"
              >
                <FiDownload className="w-4 h-4" />
                {keiriBusy === 'all_' ? '生成中...' : '一括出力'}
              </button>
              <button
                onClick={handleKintoneCsv}
                disabled={!!keiriBusy}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-primary-500 text-white text-sm font-semibold disabled:opacity-40"
              >
                <FiDownload className="w-4 h-4" />
                {keiriBusy === 'kintone_' ? '生成中...' : 'kintone取込用CSV'}
              </button>
              {kintoneWarnings.length > 0 && (
                <div className="bg-red-50 rounded-xl p-3 text-sm leading-relaxed text-red-800">
                  <p className="font-bold">取り込む前に確認してください</p>
                  <ul className="mt-1 list-disc pl-5 space-y-1">
                    {kintoneWarnings.map((w, i) => <li key={i}>{w}</li>)}
                  </ul>
                </div>
              )}
            </div>
          </div>

          <OtherSalesCard from={from} to={to} onChanged={load} />

          <SalesExportUrlCard />

          {/* 棒グラフ */}
          <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-4 space-y-3">
            {entries.length === 0 ? (
              <p className="text-center text-gray-400 py-4">データがありません</p>
            ) : (
              entries.map(([key, val]) => (
                <div key={key}>
                  <div className="flex justify-between text-sm mb-1">
                    <span className="text-gray-600 font-medium">{key}</span>
                    <span className="text-gray-700 font-bold">¥{val.total.toLocaleString()} ({val.count}件)</span>
                  </div>
                  <div className="w-full bg-gray-100 rounded-full h-3">
                    <div
                      className="bg-gradient-to-r from-primary-500 to-primary-400 h-3 rounded-full transition-all duration-500"
                      style={{ width: `${(val.total / maxTotal) * 100}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
};


// ============ その他の売上（イベント参加費・登録料・更新料など） ============
// イベント参加費と月額会員の登録料／更新料は、カード・PayPay で決済された日に自動で入る（一覧に「自動」と出る）。
// ここで入力するのは、銀行振込で受け取った分だけ。どちらも売上タブ・経理用CSV・RPA用CSV の全部に出る
const OtherSalesCard: React.FC<{ from: string; to: string; onChanged: () => void }> = ({ from, to, onChanged }) => {
  const [list, setList] = React.useState<OtherSale[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [date, setDate] = React.useState(format(new Date(), 'yyyy-MM-dd'));
  const [location, setLocation] = React.useState<LocationId>('ASP');
  const [category, setCategory] = React.useState('EVENT_FEE');
  const [amount, setAmount] = React.useState('');
  const [payMethod, setPayMethod] = React.useState('振込');
  const [memo, setMemo] = React.useState('');

  const reload = React.useCallback(() => {
    adminApi.getOtherSales({ from, to }).then(setList).catch(console.error);
  }, [from, to]);
  React.useEffect(reload, [reload]);

  const handleAdd = async () => {
    const n = Number(amount);
    if (!date) { setError('日付を入力してください'); return; }
    if (!Number.isInteger(n) || n <= 0) { setError('金額は 1 円以上の整数で入力してください'); return; }
    setError('');
    setBusy(true);
    try {
      await adminApi.createOtherSale({ date, location, category, amount: n, payMethod, memo: memo.trim() });
      setAmount('');
      setMemo('');
      reload();
      onChanged();
    } catch (e) {
      console.error(e);
      setError('登録に失敗しました。もう一度お試しください');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (o: OtherSale) => {
    const name = OTHER_SALE_CATEGORIES[o.category] || o.category;
    if (!window.confirm(`${o.date} ${name} ¥${o.amount.toLocaleString()} を削除しますか？`)) return;
    setBusy(true);
    try {
      await adminApi.deleteOtherSale(o.id);
      reload();
      onChanged();
    } catch (e) {
      console.error(e);
      alert('削除に失敗しました');
    } finally {
      setBusy(false);
    }
  };

  const inputClass = 'w-full px-3 py-2.5 border rounded-lg text-base';
  const labelClass = 'block text-sm font-semibold text-gray-700 mb-1';
  return (
    <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-4 space-y-4">
      <div>
        <p className="text-base font-bold text-gray-900">その他の売上（イベント参加費・登録料など）</p>
        <p className="text-sm text-gray-500 mt-1 leading-relaxed">
          イベント参加費（申込みのとき）と、月額会員の登録料・更新料（毎月の更新日）は、カード・PayPay で決済された日に自動でここに入ります。入力は要りません。銀行振込で受け取った分（行政関連の団体、カード決済ができなかったとき）だけ、下の欄で入力してください。どちらも、上の合計売上・日別／月別、経理用CSV、RPA用の売上CSVのすべてに同じ金額で出ます。
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelClass}>日付（受け取った日）</label>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>拠点</label>
          <select value={location} onChange={(e) => setLocation(e.target.value as LocationId)} className={inputClass}>
            {(['ASP', 'YABASE'] as LocationId[]).map((loc) => (
              <option key={loc} value={loc}>{getLocationName(loc)}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelClass}>種別</label>
          <select value={category} onChange={(e) => setCategory(e.target.value)} className={inputClass}>
            {Object.entries(OTHER_SALE_CATEGORIES).map(([key, name]) => (
              <option key={key} value={key}>{name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelClass}>受け取り方法</label>
          <select value={payMethod} onChange={(e) => setPayMethod(e.target.value)} className={inputClass}>
            {OTHER_SALE_PAY_METHODS.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelClass}>金額（税込・円）</label>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="例: 3300"
            className={inputClass}
          />
        </div>
        <div>
          <label className={labelClass}>メモ（任意）</label>
          <input
            type="text"
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            maxLength={200}
            placeholder="例: 親子体操イベント 6名分"
            className={inputClass}
          />
        </div>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button
        onClick={handleAdd}
        disabled={busy}
        className="w-full flex items-center justify-center gap-2 py-3 rounded-lg bg-primary-500 text-white text-base font-semibold disabled:opacity-40"
      >
        <FiPlus className="w-4 h-4" /> {busy ? '処理中...' : 'この売上を登録する'}
      </button>

      <div>
        <p className="text-sm font-semibold text-gray-700 mb-2">集計期間内のその他の売上（{list.length}件）</p>
        {list.length === 0 ? (
          <p className="text-sm text-gray-400">この期間の登録はありません</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {list.map((o) => (
              <li key={o.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-gray-900">
                    {o.date}　{OTHER_SALE_CATEGORIES[o.category] || o.category}　¥{o.amount.toLocaleString()}
                  </p>
                  <p className="text-sm text-gray-500 truncate">
                    {getLocationName(o.location)}{o.payMethod ? `・${o.payMethod}` : ''}{o.memo ? `・${o.memo}` : ''}
                  </p>
                </div>
                {o.source === 'STRIPE' ? (
                  <span className="shrink-0 text-sm text-gray-500">自動</span>
                ) : (
                  <button
                    onClick={() => handleDelete(o)}
                    disabled={busy}
                    aria-label="この売上を削除"
                    className="shrink-0 p-2 text-red-500 hover:bg-red-50 rounded-lg disabled:opacity-40"
                  >
                    <FiTrash2 className="w-4 h-4" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

// ============ RPA向け 売上CSVの専用URL ============
const SalesExportUrlCard: React.FC = () => {
  const [url, setUrl] = React.useState('');
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [copied, setCopied] = React.useState(false);

  const load = async () => {
    setBusy(true);
    try {
      setUrl((await adminApi.getSalesExportUrl()).url);
      setOpen(true);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'URLの取得に失敗しました');
    } finally {
      setBusy(false);
    }
  };
  const regenerate = async () => {
    if (!confirm('URLを作り直しますか？\n今のURLは使えなくなります（RPAの設定も新しいURLに変更が必要です）')) return;
    setBusy(true);
    try {
      setUrl((await adminApi.regenerateSalesExportUrl()).url);
    } finally {
      setBusy(false);
    }
  };
  const copy = () => {
    navigator.clipboard.writeText(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <FiDownload className="w-4 h-4" />
        RPA用 売上CSVのURL
      </div>
      <div className="panel-body space-y-3">
        <p className="text-gray-600 leading-relaxed" style={{ fontSize: '14px' }}>
          このURLを開くだけで、前日に利用があった分の売上CSVがダウンロードされます。LINEログインは不要です。
          上の売上（日別）と同じ数え方なので、同じ日の金額（税込）を足すと日別の売上と一致します。
          入っているのは売上に数えるものだけで、無料のキャンセル・未決済は出ません。合計行もありません。
          利用開始の24時間前を過ぎてからのキャンセルは、「売上種別」が「キャンセル料」の行として利用日に入ります。
          下の「その他の売上」に入力したイベント参加費・登録料なども、受け取った日の行として入ります（「売上種別」の列で見分けられます）。
        </p>
        <p className="text-gray-600 leading-relaxed" style={{ fontSize: '14px' }}>
          末尾に <code className="bg-gray-100 px-1 rounded">&amp;date=2026-12-01</code> を付けると日付を指定できます。
          期間でまとめて取るときは <code className="bg-gray-100 px-1 rounded">&amp;from=2026-12-01&amp;to=2026-12-31</code> を付けます（両端の日を含む。期間の上限はありません）。
          カード決済の入金・返金を、お金が動いた日ごとに見たいときは <code className="bg-gray-100 px-1 rounded">&amp;basis=payment</code> を付けます。
        </p>
        {!open ? (
          <button
            onClick={load}
            disabled={busy}
            className="w-full py-2.5 rounded-lg bg-gray-800 text-white text-sm font-semibold disabled:opacity-40"
          >
            {busy ? '取得中...' : 'URLを表示'}
          </button>
        ) : (
          <>
            <div className="bg-gray-50 border border-gray-200 rounded-lg p-3 break-all text-xs text-gray-700">{url}</div>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={copy}
                className="flex items-center justify-center gap-1.5 py-2.5 rounded-lg bg-primary-500 text-white text-sm font-semibold"
              >
                <FiCopy className="w-4 h-4" />
                {copied ? 'コピーしました' : 'コピー'}
              </button>
              <button
                onClick={regenerate}
                disabled={busy}
                className="py-2.5 rounded-lg border border-gray-300 text-gray-700 text-sm font-semibold disabled:opacity-40"
              >
                URLを作り直す
              </button>
            </div>
            <p className="text-xs text-red-500 leading-relaxed">
              このURLを知っている人は誰でも売上を見られます。社外の人には共有しないでください。漏れた場合は「URLを作り直す」を押してください。
            </p>
          </>
        )}
      </div>
    </div>
  );
};

// ============ 管理者タブ ============
const AdminUsersTab: React.FC = () => {
  const [admins, setAdmins] = React.useState<AdminMember[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState('');
  const [results, setResults] = React.useState<AdminUser[]>([]);
  const [searching, setSearching] = React.useState(false);
  const [searched, setSearched] = React.useState(false);
  const [busyId, setBusyId] = React.useState('');

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      setAdmins(await adminApi.getAdminUsers());
    } finally {
      setLoading(false);
    }
  }, []);
  React.useEffect(() => {
    load();
  }, [load]);

  const doSearch = async () => {
    if (!search.trim()) return;
    setSearching(true);
    try {
      setResults(await adminApi.getAdminCandidates(search.trim()));
      setSearched(true);
    } finally {
      setSearching(false);
    }
  };

  const add = async (u: AdminUser) => {
    if (!confirm(`${u.name || u.displayName} さんを管理者にしますか？\n管理画面のすべての操作（予約・売上・会員の閲覧と編集）ができるようになります。`)) return;
    setBusyId(u.lineUserId);
    try {
      await adminApi.addAdminUser(u.lineUserId);
      await load();
    } catch (e) {
      alert(e instanceof Error ? e.message : '追加に失敗しました');
    } finally {
      setBusyId('');
    }
  };

  const remove = async (a: AdminMember) => {
    if (!confirm(`${a.name || a.displayName || 'この方'} を管理者から外しますか？`)) return;
    setBusyId(a.lineUserId);
    try {
      await adminApi.removeAdminUser(a.lineUserId);
      await load();
    } catch (e) {
      alert(e instanceof Error ? e.message : '削除に失敗しました');
    } finally {
      setBusyId('');
    }
  };

  const adminIds = new Set(admins.map((a) => a.lineUserId));

  return (
    <div className="space-y-6">
      <div className="panel">
        <div className="panel-header">
          <FiShield className="w-4 h-4" />
          管理者一覧
        </div>
        <div className="panel-body">
          {loading ? (
            <Loading />
          ) : (
            <ul className="divide-y divide-gray-100">
              {admins.map((a) => (
                <li key={a.lineUserId} className="flex items-center gap-3 py-3">
                  {a.pictureUrl ? (
                    <img src={a.pictureUrl} alt="" className="w-10 h-10 rounded-full object-cover" />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-gray-200 flex items-center justify-center">
                      <FiUser className="w-5 h-5 text-gray-400" />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-gray-900 truncate" style={{ fontSize: '15px' }}>
                      {a.name || a.displayName || '（未登録のユーザー）'}
                      {a.isSelf && <span className="ml-2 text-xs text-primary-600">あなた</span>}
                    </p>
                    {a.name && a.displayName && <p className="text-xs text-gray-500 truncate">LINE名: {a.displayName}</p>}
                  </div>
                  {a.fixed ? (
                    <span className="text-[11px] text-gray-400 text-right leading-tight">システム設定<br />（削除不可）</span>
                  ) : a.isSelf ? null : (
                    <button
                      onClick={() => remove(a)}
                      disabled={busyId === a.lineUserId}
                      className="flex items-center gap-1 text-sm text-red-500 border border-red-200 rounded-lg px-3 py-1.5 disabled:opacity-40"
                    >
                      <FiTrash2 className="w-4 h-4" />
                      外す
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="panel">
        <div className="panel-header">
          <FiPlus className="w-4 h-4" />
          管理者を追加
        </div>
        <div className="panel-body space-y-3">
          <p className="text-gray-600 leading-relaxed" style={{ fontSize: '14px' }}>
            追加したい方に、先に一度このミニアプリを開いてもらってから、名前で検索してください。
          </p>
          <div className="flex gap-2">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && doSearch()}
              placeholder="名前・LINE名で検索"
              className="flex-1 border border-gray-300 rounded-lg px-3 py-2.5"
              style={{ fontSize: '16px' }}
            />
            <button
              onClick={doSearch}
              disabled={searching}
              className="flex items-center gap-1 px-4 rounded-lg bg-gray-800 text-white text-sm font-semibold disabled:opacity-40"
            >
              <FiSearch className="w-4 h-4" />
              検索
            </button>
          </div>
          {results.length > 0 && (
            <ul className="divide-y divide-gray-100 border border-gray-100 rounded-lg">
              {results
                .filter((u) => !!u.lineUserId)
                .map((u) => (
                  <li key={u.id} className="flex items-center gap-3 px-3 py-2.5">
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-gray-900 truncate" style={{ fontSize: '15px' }}>{u.name || u.displayName}</p>
                      {u.name && <p className="text-xs text-gray-500 truncate">LINE名: {u.displayName}</p>}
                      {u.updatedAt && (
                        <p className="text-xs text-gray-500">
                          最後に開いた日: {new Date(u.updatedAt).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' })}
                        </p>
                      )}
                    </div>
                    {adminIds.has(u.lineUserId) ? (
                      <span className="text-xs text-gray-400">管理者</span>
                    ) : (
                      <button
                        onClick={() => add(u)}
                        disabled={busyId === u.lineUserId}
                        className="text-sm text-white bg-primary-500 rounded-lg px-3 py-1.5 disabled:opacity-40"
                      >
                        管理者にする
                      </button>
                    )}
                  </li>
                ))}
            </ul>
          )}
          {searched && !searching && results.length === 0 && (
            <p className="text-gray-600 leading-relaxed" style={{ fontSize: '14px' }}>
              見つかりませんでした。追加したい方にこのミニアプリを一度開いてもらってから、もう一度検索してください。
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

// ============ 自動通知設定タブ ============
const NotificationSettingsTab: React.FC = () => {
  const [tpl, setTpl] = React.useState<NotificationTemplates | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [isSaving, setIsSaving] = React.useState(false);
  const [savedMsg, setSavedMsg] = React.useState('');

  React.useEffect(() => {
    adminApi.getNotificationSettings()
      .then(setTpl)
      .catch(console.error)
      .finally(() => setIsLoading(false));
  }, []);

  const handleSave = async () => {
    if (!tpl) return;
    setIsSaving(true);
    setSavedMsg('');
    try {
      const saved = await adminApi.updateNotificationSettings(tpl);
      setTpl(saved);
      setSavedMsg('保存しました');
      setTimeout(() => setSavedMsg(''), 3000);
    } catch (e) {
      console.error(e);
      alert('保存に失敗しました');
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) return <Loading text="読み込み中..." />;
  if (!tpl) return <p className="text-center text-gray-400 py-8">読み込みに失敗しました</p>;

  const fields: { key: keyof NotificationTemplates; label: string; hint: string }[] = [
    { key: 'bookingComplete', label: '予約完了通知（利用開始案内）', hint: '使用可能: {location} {facility} {date} {time} {price} {pin}' },
    { key: 'bookingCancelled', label: 'キャンセル完了通知', hint: '使用可能: {location} {facility} {date} {time}' },
    { key: 'eventComplete', label: 'イベント予約完了通知', hint: '使用可能: {title} {date} {time}' },
  ];

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-4">
        <label className="flex items-center justify-between">
          <div>
            <p className="font-bold text-gray-900 text-sm">LINE自動通知</p>
            <p className="text-xs text-gray-500 mt-0.5">予約・キャンセル完了時にLINEへ自動送信します</p>
          </div>
          <input
            type="checkbox"
            checked={tpl.enabled}
            onChange={(e) => setTpl({ ...tpl, enabled: e.target.checked })}
            className="w-5 h-5"
          />
        </label>
      </div>

      {fields.map(({ key, label, hint }) => (
        <div key={key} className="bg-white rounded-2xl shadow-card border border-gray-100 p-4">
          <p className="font-semibold text-gray-800 text-sm mb-1">{label}</p>
          <p className="text-[11px] text-gray-400 mb-2">{hint}</p>
          <textarea
            value={String(tpl[key])}
            onChange={(e) => setTpl({ ...tpl, [key]: e.target.value })}
            rows={6}
            className="w-full px-3 py-2 border rounded-lg text-sm leading-relaxed"
          />
        </div>
      ))}

      <div className="flex items-center gap-3">
        <Button onClick={handleSave} disabled={isSaving} className="flex-1">
          {isSaving ? '保存中...' : '保存する'}
        </Button>
        {savedMsg && <span className="text-sm text-green-600 font-semibold">{savedMsg}</span>}
      </div>
      <p className="text-xs text-gray-400 px-1">
        ※ LINE通知には環境変数 LINE_CHANNEL_ACCESS_TOKEN の設定が必要です。未設定の場合は通知は送信されません。
      </p>
    </div>
  );
};

// ============ 料金マスタ設定タブ ============
const DAYTYPE_LABELS: Record<string, string> = { WEEKDAY: '平日', WEEKEND: '土日祝' };
const SLOT_LABELS: Record<string, string> = { DAYTIME: '昼（〜17時）', EVENING: '夜（17時〜）', ALLDAY: '全日' };

const PricingTab: React.FC = () => {
  const [table, setTable] = React.useState<PriceTable | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [isSaving, setIsSaving] = React.useState(false);
  const [savedMsg, setSavedMsg] = React.useState('');

  React.useEffect(() => {
    adminApi.getPricePlans()
      .then(setTable)
      .catch(console.error)
      .finally(() => setIsLoading(false));
  }, []);

  const setVal = (loc: string, fac: string, day: string, slot: string, value: number) => {
    setTable((prev) => {
      if (!prev) return prev;
      const next: PriceTable = JSON.parse(JSON.stringify(prev));
      next[loc][fac][day][slot] = value;
      return next;
    });
  };

  const handleSave = async () => {
    if (!table) return;
    setIsSaving(true);
    setSavedMsg('');
    try {
      const saved = await adminApi.updatePricePlans(table);
      setTable(saved);
      setSavedMsg('保存しました（以降の予約に反映されます）');
      setTimeout(() => setSavedMsg(''), 4000);
    } catch (e) {
      console.error(e);
      alert('保存に失敗しました');
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) return <Loading text="読み込み中..." />;
  if (!table) return <p className="text-center text-gray-400 py-8">読み込みに失敗しました</p>;

  return (
    <div className="space-y-4">
      <p className="text-xs text-gray-500 px-1">
        料金（税込・円/時間）を編集できます。保存すると以降の新規予約の課金に反映されます。
        ※会員割引の設定は「会員」タブで行います。
      </p>
      {Object.keys(table).map((loc) => (
        <div key={loc} className="bg-white rounded-2xl shadow-card border border-gray-100 p-4 space-y-3">
          <p className="font-bold text-gray-900">{getLocationName(loc as LocationId)}</p>
          {Object.keys(table[loc]).map((fac) => (
            <div key={fac} className="border border-gray-100 rounded-xl p-3">
              <p className="text-sm font-semibold text-gray-700 mb-2">
                {getFacilityName(loc as LocationId, fac as Parameters<typeof getFacilityName>[1])}
              </p>
              <div className="space-y-2">
                {Object.keys(table[loc][fac]).map((day) =>
                  Object.keys(table[loc][fac][day]).map((slot) => (
                    <div key={`${day}-${slot}`} className="flex items-center justify-between gap-2">
                      <span className="text-xs text-gray-600">
                        {DAYTYPE_LABELS[day] || day}・{SLOT_LABELS[slot] || slot}
                      </span>
                      <div className="flex items-center gap-1">
                        <span className="text-xs text-gray-400">¥</span>
                        <input
                          type="number"
                          min={0}
                          step={50}
                          value={table[loc][fac][day][slot]}
                          onChange={(e) => setVal(loc, fac, day, slot, Math.max(0, Number(e.target.value)))}
                          className="w-24 px-2 py-1.5 border rounded-lg text-sm text-right"
                        />
                        <span className="text-xs text-gray-400">/h</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          ))}
        </div>
      ))}
      <div className="flex items-center gap-3">
        <Button onClick={handleSave} disabled={isSaving} className="flex-1">
          {isSaving ? '保存中...' : '保存する'}
        </Button>
      </div>
      {savedMsg && <p className="text-sm text-green-600 font-semibold px-1">{savedMsg}</p>}
    </div>
  );
};

// ============ 施設プロフィール設定タブ ============
const FacilityProfilesTab: React.FC = () => {
  const [profiles, setProfiles] = React.useState<FacilityProfiles>({});
  const [isLoading, setIsLoading] = React.useState(true);
  const [isSaving, setIsSaving] = React.useState(false);
  const [savedMsg, setSavedMsg] = React.useState('');

  React.useEffect(() => {
    adminApi.getFacilityProfiles()
      .then((p) => setProfiles(p || {}))
      .catch(console.error)
      .finally(() => setIsLoading(false));
  }, []);

  const setLoc = (loc: LocationId, patch: Record<string, string>) => {
    setProfiles((prev) => ({ ...prev, [loc]: { ...prev[loc], ...patch } }));
  };
  const setFac = (loc: LocationId, fac: string, patch: Record<string, string>) => {
    setProfiles((prev) => {
      const locData = prev[loc] || {};
      const facs = locData.facilities || {};
      return { ...prev, [loc]: { ...locData, facilities: { ...facs, [fac]: { ...facs[fac], ...patch } } } };
    });
  };

  const handleSave = async () => {
    setIsSaving(true);
    setSavedMsg('');
    try {
      const saved = await adminApi.updateFacilityProfiles(profiles);
      setProfiles(saved || profiles);
      setSavedMsg('保存しました');
      setTimeout(() => setSavedMsg(''), 3000);
    } catch (e) {
      console.error(e);
      alert('保存に失敗しました');
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) return <Loading text="読み込み中..." />;

  return (
    <div className="space-y-4">
      <p className="text-xs text-gray-500 px-1">
        施設の概要・住所・外観サムネイル（画像URL）を編集できます。空欄の項目は初期設定の表示になります。
        サムネイル画像は <code className="bg-gray-100 px-1 rounded">/images/ファイル名</code> または外部URLを指定できます。
      </p>
      {LOCATIONS.map((loc) => {
        const o = profiles[loc.id] || {};
        return (
          <div key={loc.id} className="bg-white rounded-2xl shadow-card border border-gray-100 p-4 space-y-3">
            <p className="font-bold text-gray-900">{loc.name}</p>
            <div>
              <label className="text-xs font-semibold text-gray-500">説明（一覧の短い説明）</label>
              <input
                value={o.description ?? ''}
                placeholder={loc.description}
                onChange={(e) => setLoc(loc.id, { description: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg text-sm mt-1"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-gray-500">住所</label>
              <input
                value={o.address ?? ''}
                placeholder={loc.address}
                onChange={(e) => setLoc(loc.id, { address: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg text-sm mt-1"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-gray-500">外観サムネイル画像URL</label>
              <input
                value={o.imageUrl ?? ''}
                placeholder={loc.imageUrl || '/images/space.asp.gif'}
                onChange={(e) => setLoc(loc.id, { imageUrl: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg text-sm mt-1"
              />
              {(o.imageUrl || loc.imageUrl) && (
                <img src={o.imageUrl || loc.imageUrl} alt="" className="mt-2 h-24 w-full object-cover rounded-lg bg-gray-100" />
              )}
            </div>
            <div>
              <label className="text-xs font-semibold text-gray-500">施設概要（選択画面に表示する詳しい説明）</label>
              <textarea
                value={o.overview ?? ''}
                placeholder="例）駐車場あり。更衣室・シャワー完備。バスケットゴール2面..."
                onChange={(e) => setLoc(loc.id, { overview: e.target.value })}
                rows={3}
                className="w-full px-3 py-2 border rounded-lg text-sm mt-1 leading-relaxed"
              />
            </div>
            <div className="border-t border-gray-100 pt-3 space-y-3">
              <p className="text-xs font-semibold text-gray-600">施設ごとの説明・営業時間</p>
              {(LOCATION_FACILITIES[loc.id] || []).map((f) => {
                const fo = o.facilities?.[f.id] || {};
                return (
                  <div key={f.id} className="bg-gray-50 rounded-xl p-3 space-y-2">
                    <p className="text-sm font-semibold text-gray-800">{f.name}</p>
                    <input
                      value={fo.description ?? ''}
                      placeholder={f.description}
                      onChange={(e) => setFac(loc.id, f.id, { description: e.target.value })}
                      className="w-full px-3 py-2 border rounded-lg text-sm"
                    />
                    <input
                      value={fo.operatingHours ?? ''}
                      placeholder={f.operatingHours}
                      onChange={(e) => setFac(loc.id, f.id, { operatingHours: e.target.value })}
                      className="w-full px-3 py-2 border rounded-lg text-sm"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
      <div className="flex items-center gap-3">
        <Button onClick={handleSave} disabled={isSaving} className="flex-1">
          {isSaving ? '保存中...' : '保存する'}
        </Button>
        {savedMsg && <span className="text-sm text-green-600 font-semibold">{savedMsg}</span>}
      </div>
    </div>
  );
};

// ============ お知らせ管理タブ ============
const AnnouncementsTab: React.FC = () => {
  const [items, setItems] = React.useState<Announcement[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [showForm, setShowForm] = React.useState(false);
  const emptyForm = {
    title: '',
    body: '',
    location: '' as '' | 'ASP' | 'YABASE',
    priority: 'info' as AnnouncementPriority,
    startDate: '',
    endDate: '',
    isActive: true,
  };
  const [form, setForm] = React.useState(emptyForm);

  const load = () => {
    adminApi.getAnnouncements()
      .then(setItems)
      .catch(console.error)
      .finally(() => setIsLoading(false));
  };

  React.useEffect(load, []);

  const handleCreate = async () => {
    try {
      await adminApi.createAnnouncement({
        title: form.title,
        body: form.body,
        location: form.location || null,
        priority: form.priority,
        startDate: form.startDate || null,
        endDate: form.endDate || null,
        isActive: form.isActive,
      });
      setShowForm(false);
      setForm(emptyForm);
      load();
    } catch (e) {
      console.error(e);
    }
  };

  const handleToggleActive = async (a: Announcement) => {
    await adminApi.updateAnnouncement(a.id, { isActive: !a.isActive });
    load();
  };

  const handleDelete = async (id: string) => {
    if (!confirm('削除しますか？')) return;
    await adminApi.deleteAnnouncement(id);
    load();
  };

  if (isLoading) return <Loading text="読み込み中..." />;

  return (
    <div className="space-y-4">
      <Button onClick={() => setShowForm(!showForm)}>
        <FiPlus className="w-4 h-4" /> {showForm ? '閉じる' : 'お知らせ作成'}
      </Button>

      {showForm && (
        <div className="bg-white p-5 rounded-2xl shadow-card border border-gray-100 space-y-3">
          <input
            placeholder="タイトル" value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            className="w-full px-3 py-2 border rounded-lg text-sm"
          />
          <textarea
            placeholder="本文" value={form.body}
            onChange={(e) => setForm({ ...form, body: e.target.value })}
            className="w-full px-3 py-2 border rounded-lg text-sm" rows={4}
          />
          <div className="grid grid-cols-2 gap-2">
            <select
              value={form.location}
              onChange={(e) => setForm({ ...form, location: e.target.value as typeof form.location })}
              className="px-3 py-2 border rounded-lg text-sm"
            >
              <option value="">全拠点</option>
              <option value="ASP">ASPのみ</option>
              <option value="YABASE">やばせのみ</option>
            </select>
            <select
              value={form.priority}
              onChange={(e) => setForm({ ...form, priority: e.target.value as AnnouncementPriority })}
              className="px-3 py-2 border rounded-lg text-sm"
            >
              <option value="info">通常</option>
              <option value="warning">注意</option>
              <option value="critical">重要</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs text-gray-500">表示開始日（任意）</label>
              <input
                type="date" value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="text-xs text-gray-500">表示終了日（任意）</label>
              <input
                type="date" value={form.endDate}
                onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg text-sm"
              />
            </div>
          </div>
          <Button fullWidth onClick={handleCreate} disabled={!form.title || !form.body}>作成</Button>
        </div>
      )}

      {items.length === 0 && !showForm && (
        <p className="text-center text-gray-400 py-8">お知らせがありません</p>
      )}

      {items.map((a) => (
        <div
          key={a.id}
          className={clsx(
            'bg-white p-4 rounded-2xl shadow-card border',
            a.isActive ? 'border-gray-100' : 'border-gray-200 opacity-60'
          )}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap mb-1">
                <span className={clsx(
                  'inline-block px-2 py-0.5 rounded-md text-[10px] font-bold border',
                  PRIORITY_STYLE[a.priority]
                )}>
                  {PRIORITY_LABEL[a.priority]}
                </span>
                {a.location && (
                  <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-semibold bg-gray-100 text-gray-600">
                    {a.location === 'ASP' ? 'ASP' : 'やばせ'}限定
                  </span>
                )}
                {!a.isActive && (
                  <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-semibold bg-gray-100 text-gray-500">
                    非表示
                  </span>
                )}
              </div>
              <h3 className="font-bold text-gray-900">{a.title}</h3>
              <p className="text-sm text-gray-600 mt-1 whitespace-pre-wrap">{a.body}</p>
              {(a.startDate || a.endDate) && (
                <p className="text-xs text-gray-400 mt-2">
                  期間: {a.startDate || '指定なし'} 〜 {a.endDate || '指定なし'}
                </p>
              )}
            </div>
            <div className="flex flex-col gap-1">
              <button
                onClick={() => handleToggleActive(a)}
                className="p-2 text-primary-500 hover:text-primary-700 text-xs font-semibold"
              >
                {a.isActive ? '非表示' : '表示'}
              </button>
              <button
                onClick={() => handleDelete(a.id)}
                className="p-2 text-red-400 hover:text-red-600"
              >
                <FiTrash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
};


// ============ スタッフ入館タブ（業者・清掃のシルバー人材など、曜日・時間帯限定PIN） ============
const STAFF_KIND_LABEL: Record<StaffAccessKind, string> = {
  VENDOR: '業者',
  CLEANING: '清掃',
  OTHER: 'その他',
};
const STAFF_DOOR_LABEL: Record<StaffDoor, string> = {
  ENTRANCE: 'ASP 玄関',
  GYM: 'ASP 体育館',
  TRAINING: 'ASP トレーニングルーム',
  YABASE: 'やばせ',
};
const DOORS_BY_LOCATION: Record<LocationId, StaffDoor[]> = {
  ASP: ['ENTRANCE', 'GYM', 'TRAINING'],
  YABASE: ['YABASE'],
};
const WEEKDAYS: Array<{ key: Weekday; label: string }> = [
  { key: 'mon', label: '月' }, { key: 'tue', label: '火' }, { key: 'wed', label: '水' },
  { key: 'thu', label: '木' }, { key: 'fri', label: '金' }, { key: 'sat', label: '土' }, { key: 'sun', label: '日' },
];

const StaffAccessTab: React.FC = () => {
  const [items, setItems] = React.useState<StaffAccess[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [showForm, setShowForm] = React.useState(false);
  const [isSaving, setIsSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [issued, setIssued] = React.useState<StaffAccess | null>(null);
  const today = format(new Date(), 'yyyy-MM-dd');
  const emptyForm = {
    name: '',
    kind: 'CLEANING' as StaffAccessKind,
    location: 'ASP' as LocationId,
    doors: ['ENTRANCE', 'GYM', 'TRAINING'] as StaffDoor[],
    startDate: today,
    endDate: format(new Date(new Date().getFullYear(), 11, 31), 'yyyy-MM-dd'),
    days: ['mon', 'tue', 'wed', 'thu', 'fri'] as Weekday[],
    startTime: '09:00',
    endTime: '12:00',
    note: '',
  };
  const [form, setForm] = React.useState(emptyForm);

  const load = () => {
    adminApi.getStaffAccesses()
      .then(setItems)
      .catch(console.error)
      .finally(() => setIsLoading(false));
  };
  React.useEffect(load, []);

  const toggle = <T,>(list: T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const changeLocation = (location: LocationId) => {
    setForm({ ...form, location, doors: DOORS_BY_LOCATION[location] });
  };

  const handleCreate = async () => {
    setError(null);
    setIsSaving(true);
    try {
      const created = await adminApi.createStaffAccess({
        name: form.name.trim(),
        kind: form.kind,
        location: form.location,
        doors: form.doors,
        startDate: form.startDate,
        endDate: form.endDate,
        days: form.days,
        startTime: form.startTime,
        endTime: form.endTime,
        note: form.note.trim() || undefined,
      });
      setIssued(created);
      setShowForm(false);
      setForm(emptyForm);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (a: StaffAccess) => {
    if (!confirm(`「${a.name}」のカギを無効にしますか？（すぐに開かなくなります）`)) return;
    try {
      await adminApi.deleteStaffAccess(a.id);
      load();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  };

  const dayLabel = (days: Weekday[]) => WEEKDAYS.filter((w) => days.includes(w.key)).map((w) => w.label).join('');
  const isExpired = (a: StaffAccess) => a.endDate < today;
  const canSubmit = form.name.trim() && form.doors.length > 0 && form.days.length > 0
    && form.startDate && form.endDate && form.startDate <= form.endDate && form.startTime < form.endTime;

  if (isLoading) return <Loading text="読み込み中..." />;

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600 leading-relaxed">
        予約と関係なく、決めた曜日・時間帯だけ開く暗証番号を発行します。自販機の業者や清掃のシルバー人材の方に渡してください。
      </p>

      <Button onClick={() => { setShowForm(!showForm); setError(null); }}>
        <FiPlus className="w-4 h-4" /> {showForm ? '閉じる' : 'カギを発行する'}
      </Button>

      {issued && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 space-y-2">
          <p className="text-sm font-semibold text-emerald-800">カギを発行しました</p>
          <p className="text-3xl font-bold tracking-widest text-emerald-900">{issued.pinCode}</p>
          <p className="text-sm text-emerald-800">
            {issued.name} / {dayLabel(issued.days)}曜 {issued.startTime}〜{issued.endTime} / {issued.startDate}〜{issued.endDate}
          </p>
          <p className="text-xs text-emerald-700">この番号を相手に伝えてください。一覧からいつでも確認できます。</p>
          <button onClick={() => setIssued(null)} className="text-xs text-emerald-700 underline">閉じる</button>
        </div>
      )}

      {showForm && (
        <div className="bg-white p-5 rounded-2xl shadow-card border border-gray-100 space-y-3">
          <input
            placeholder="名前（例: 清掃シルバー 佐藤さん / 自販機業者）" value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="w-full px-3 py-2 border rounded-lg text-sm"
          />
          <div className="grid grid-cols-2 gap-2">
            <select
              value={form.kind}
              onChange={(e) => setForm({ ...form, kind: e.target.value as StaffAccessKind })}
              className="px-3 py-2 border rounded-lg text-sm"
            >
              {(Object.keys(STAFF_KIND_LABEL) as StaffAccessKind[]).map((k) => (
                <option key={k} value={k}>{STAFF_KIND_LABEL[k]}</option>
              ))}
            </select>
            <select
              value={form.location}
              onChange={(e) => changeLocation(e.target.value as LocationId)}
              className="px-3 py-2 border rounded-lg text-sm"
            >
              <option value="ASP">ASP</option>
              <option value="YABASE">やばせ</option>
            </select>
          </div>

          <div>
            <label className="text-xs text-gray-500">開けるドア</label>
            <div className="flex flex-wrap gap-2 mt-1">
              {DOORS_BY_LOCATION[form.location].map((d) => (
                <button
                  key={d} type="button"
                  onClick={() => setForm({ ...form, doors: toggle(form.doors, d) })}
                  className={clsx(
                    'px-3 py-1.5 rounded-lg text-sm border font-semibold',
                    form.doors.includes(d) ? 'bg-primary-600 text-white border-primary-600' : 'bg-white text-gray-600 border-gray-300'
                  )}
                >
                  {STAFF_DOOR_LABEL[d]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-xs text-gray-500">曜日</label>
            <div className="grid grid-cols-7 gap-1 mt-1">
              {WEEKDAYS.map((w) => (
                <button
                  key={w.key} type="button"
                  onClick={() => setForm({ ...form, days: toggle(form.days, w.key) })}
                  className={clsx(
                    'py-2 rounded-lg text-sm border font-semibold',
                    form.days.includes(w.key) ? 'bg-primary-600 text-white border-primary-600' : 'bg-white text-gray-600 border-gray-300'
                  )}
                >
                  {w.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs text-gray-500">入れる時間（から）</label>
              <input type="time" value={form.startTime} step={900}
                onChange={(e) => setForm({ ...form, startTime: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg text-sm" />
            </div>
            <div>
              <label className="text-xs text-gray-500">入れる時間（まで）</label>
              <input type="time" value={form.endTime} step={900}
                onChange={(e) => setForm({ ...form, endTime: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg text-sm" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs text-gray-500">有効期間（開始日）</label>
              <input type="date" value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg text-sm" />
            </div>
            <div>
              <label className="text-xs text-gray-500">有効期間（終了日）</label>
              <input type="date" value={form.endDate}
                onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg text-sm" />
            </div>
          </div>
          <input
            placeholder="メモ（任意）" value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
            className="w-full px-3 py-2 border rounded-lg text-sm"
          />
          {error && <p className="text-sm text-red-600">{error}</p>}
          <Button fullWidth onClick={handleCreate} disabled={!canSubmit || isSaving}>
            {isSaving ? 'カギを発行中...' : '発行する'}
          </Button>
        </div>
      )}

      {items.length === 0 && !showForm && (
        <p className="text-center text-gray-400 py-8">発行済みのカギはありません</p>
      )}

      {items.map((a) => (
        <div
          key={a.id}
          className={clsx(
            'bg-white p-4 rounded-2xl shadow-card border',
            isExpired(a) ? 'border-gray-200 opacity-60' : 'border-gray-100'
          )}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap mb-1">
                <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-bold border bg-gray-50 text-gray-700 border-gray-200">
                  {STAFF_KIND_LABEL[a.kind] || a.kind}
                </span>
                <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-semibold bg-gray-100 text-gray-600">
                  {a.location === 'ASP' ? 'ASP' : 'やばせ'}
                </span>
                {isExpired(a) && (
                  <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-semibold bg-gray-100 text-gray-500">期限切れ</span>
                )}
              </div>
              <h3 className="font-bold text-gray-900">{a.name}</h3>
              <p className="text-xl font-bold tracking-widest text-gray-800 mt-1">{a.pinCode}</p>
              <p className="text-sm text-gray-600 mt-1">
                {dayLabel(a.days)}曜 {a.startTime}〜{a.endTime}
              </p>
              <p className="text-xs text-gray-400 mt-1">
                {a.startDate} 〜 {a.endDate} / {a.doors.map((d) => STAFF_DOOR_LABEL[d]).join('・')}
              </p>
              {a.note && <p className="text-xs text-gray-500 mt-1">{a.note}</p>}
            </div>
            <button
              onClick={() => handleDelete(a)}
              className="p-2 text-red-400 hover:text-red-600"
              title="カギを無効にする"
            >
              <FiTrash2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
};

// ============ 会員管理タブ ============
const MembersTab: React.FC = () => {
  const [memberTypes, setMemberTypes] = React.useState<MemberType[]>([]);
  const [memberships, setMemberships] = React.useState<UserMembership[]>([]);
  const [users, setUsers] = React.useState<AdminUser[]>([]);
  const [search, setSearch] = React.useState('');
  // 会員情報の編集
  const [editSearch, setEditSearch] = React.useState('');
  // 会員一覧の絞り込み（'' = すべて / 'NONE' = 区分なし / それ以外は会員区分の id）
  const [editTypeFilter, setEditTypeFilter] = React.useState('');
  const [editUsers, setEditUsers] = React.useState<AdminUser[]>([]);
  const [editTarget, setEditTarget] = React.useState<AdminUser | null>(null);
  const [linkFor, setLinkFor] = React.useState<AdminUser | null>(null);
  const [editForm, setEditForm] = React.useState({ displayName: '', name: '', billingName: '', kana: '', phone: '', mobile: '', email: '', customerNumber: '', memberTypeId: '' });
  const [editSaving, setEditSaving] = React.useState(false);
  const [isLoading, setIsLoading] = React.useState(true);
  const [showTypeForm, setShowTypeForm] = React.useState(false);
  const [showAssignForm, setShowAssignForm] = React.useState(false);
  const emptyTypeForm = {
    code: '',
    name: '',
    description: '',
    gymDiscountType: 'NONE' as DiscountType,
    gymDiscountValue: 0,
    trainingDiscountType: 'NONE' as DiscountType,
    trainingDiscountValue: 0,
    sharedDiscountType: '' as DiscountType | '',
    sharedDiscountValue: 0,
    monthlyFee: 0,
    monthlyCoversTraining: false,
    sortOrder: 0,
  };
  const [typeForm, setTypeForm] = React.useState(emptyTypeForm);
  // 編集中の会員区分（null = 新しく追加）
  const [editingTypeId, setEditingTypeId] = React.useState<string | null>(null);
  const [assignForm, setAssignForm] = React.useState({
    userId: '',
    lineUserId: '',
    displayName: '',
    memberTypeId: '',
    startDate: '',
    endDate: '',
  });
  const [expandedType, setExpandedType] = React.useState<string | null>(null);
  const [importing, setImporting] = React.useState(false);
  const [importResult, setImportResult] = React.useState<{
    total: number; created: number; updated: number;
    membershipsAssigned: number; skipped: number; errors: string[];
  } | null>(null);
  const [importPreview, setImportPreview] = React.useState<{
    rows: Array<Record<string, string>>;
    summary: Record<string, number>;
  } | null>(null);

  // CSVパーサ（ダブルクォート対応）
  const parseCsvLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '', inQ = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (inQ) {
        if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (c === '"') { inQ = false; }
        else cur += c;
      } else {
        if (c === '"') inQ = true;
        else if (c === ',') { out.push(cur); cur = ''; }
        else cur += c;
      }
    }
    out.push(cur);
    return out;
  };

  const handleCsvFile = async (file: File) => {
    setImportResult(null);
    try {
      const buf = await file.arrayBuffer();
      // Shift-JIS → UTF-8
      let text: string;
      try {
        text = new TextDecoder('shift-jis').decode(buf);
      } catch {
        text = new TextDecoder('utf-8').decode(buf);
      }
      const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length < 2) throw new Error('CSVが空です');
      const header = parseCsvLine(lines[0]);
      const idx = (name: string) => header.findIndex((h) => h.trim() === name);
      const cols = {
        registeredAt: idx('登録日'),
        customerType: idx('顧客タイプ'),
        customerNumber: idx('会員番号（自動発行）'),
        displayName: idx('表示名、チーム名等'),
        name: idx('名前'),
        kana: idx('ふりがな'),
        phone: idx('電話番号'),
        mobile: idx('携帯電話'),
        email: idx('メールアドレス'),
        postalCode: idx('郵便番号'),
        address: idx('住所'),
        gender: idx('性別'),
        birthday: idx('生年月日'),
        occupation: idx('職業'),
      };
      if (cols.customerType < 0 || (cols.phone < 0 && cols.mobile < 0)) {
        throw new Error('必須列（顧客タイプ・電話番号）が見つかりません');
      }
      const rows: Array<Record<string, string>> = [];
      const summary: Record<string, number> = {};
      for (let i = 1; i < lines.length; i++) {
        const c = parseCsvLine(lines[i]);
        const row: Record<string, string> = {};
        (Object.keys(cols) as Array<keyof typeof cols>).forEach((k) => {
          const ci = cols[k];
          row[k] = ci >= 0 ? (c[ci] || '').trim() : '';
        });
        rows.push(row);
        const t = row.customerType || '(空)';
        summary[t] = (summary[t] || 0) + 1;
      }
      setImportPreview({ rows, summary });
    } catch (e: unknown) {
      alert('CSV解析に失敗しました: ' + (e as Error).message);
    }
  };

  const handleImport = async () => {
    if (!importPreview) return;
    if (!confirm(`${importPreview.rows.length}件をインポートします。よろしいですか？`)) return;
    setImporting(true);
    try {
      const result = await adminApi.importCustomers(importPreview.rows);
      setImportResult(result);
      setImportPreview(null);
      load();
    } catch (e: unknown) {
      alert('インポートに失敗しました: ' + (e as Error).message);
    } finally {
      setImporting(false);
    }
  };

  const load = () => {
    Promise.all([
      adminApi.getMemberTypes(),
      adminApi.getMemberships(),
    ])
      .then(([t, m]) => { setMemberTypes(t); setMemberships(m); })
      .catch(console.error)
      .finally(() => setIsLoading(false));
  };

  React.useEffect(load, []);

  const handleSearchUsers = async (q?: string) => {
    try {
      const list = await adminApi.getUsers(q !== undefined ? q : search);
      setUsers(list);
    } catch (e) {
      console.error(e);
    }
  };

  // ユーザーとアクティブ会員区分の対応（LINE未連携ユーザーは userId で照合）
  const findCurrentMembership = React.useCallback(
    (u: AdminUser) =>
      memberships.find(
        (m) => m.isActive && ((m.userId && m.userId === u.id) || (u.lineUserId && m.lineUserId === u.lineUserId))
      ),
    [memberships]
  );

  // 会員情報編集: 検索
  const handleEditSearch = async (q?: string) => {
    try {
      const list = await adminApi.getUsers(q !== undefined ? q : editSearch, { all: true });
      setEditUsers(list);
    } catch (e) {
      console.error(e);
      const msg = e instanceof Error ? e.message : '';
      if (/token|認証|unauthorized|invalid/i.test(msg)) {
        alert('ログインの有効期限が切れています。ミニアプリを一度閉じて開き直してください。');
      } else {
        alert(`ユーザーの取得に失敗しました${msg ? `（${msg}）` : ''}`);
      }
    }
  };

  // 会員情報編集: モーダルを開く
  const openEditUser = (u: AdminUser) => {
    const current = findCurrentMembership(u);
    setEditForm({
      displayName: u.displayName || '',
      name: u.name || '',
      billingName: u.billingName || '',
      kana: u.kana || '',
      phone: u.phone || '',
      mobile: u.mobile || '',
      email: u.email || '',
      customerNumber: u.customerNumber || '',
      memberTypeId: current?.memberTypeId || '',
    });
    setEditTarget(u);
  };

  // 会員情報編集: 保存（基本情報 + 会員区分が変わっていれば付け替え）
  const handleUnlinkLine = async () => {
    if (!editTarget) return;
    if (!confirm(`「${editTarget.displayName || 'この会員'}」の LINE 連携を外しますか？\n予約と会員区分はこの会員に残り、いま連携している LINE には表示されなくなります。`)) return;
    setEditSaving(true);
    try {
      await adminApi.unlinkLineAccount(editTarget.id);
      setEditUsers((prev) => prev.map((u) => (u.id === editTarget.id ? { ...u, lineUserId: '' } : u)));
      setEditTarget(null);
    } catch (e) {
      alert('連携を外せませんでした: ' + (e as Error).message);
    } finally {
      setEditSaving(false);
    }
  };

  const handleSaveEditUser = async () => {
    if (!editTarget) return;
    setEditSaving(true);
    try {
      await adminApi.updateUser({
        userId: editTarget.id,
        displayName: editForm.displayName,
        name: editForm.name,
        billingName: editForm.billingName,
        kana: editForm.kana,
        phone: editForm.phone,
        mobile: editForm.mobile,
        email: editForm.email,
        customerNumber: editForm.customerNumber,
      });
      const current = findCurrentMembership(editTarget);
      if (editForm.memberTypeId && editForm.memberTypeId !== (current?.memberTypeId || '')) {
        // LINE未連携（Laboraインポート等）でも userId で区分変更できる
        await adminApi.assignMembership({
          lineUserId: editTarget.lineUserId || null,
          userId: editTarget.id,
          displayName: editForm.displayName,
          memberTypeId: editForm.memberTypeId,
        });
      }
      setEditTarget(null);
      setEditUsers((prev) => prev.map((u) => (u.id === editTarget.id ? { ...u, ...editForm } : u)));
      load();
    } catch (e) {
      const msg = e instanceof Error ? e.message : '保存に失敗しました';
      alert(msg);
    } finally {
      setEditSaving(false);
    }
  };

  // 会員情報編集: 退会（ソフト削除。予約・売上履歴は保持）
  const handleWithdrawUser = async () => {
    if (!editTarget) return;
    if (!confirm(`「${editTarget.displayName || editTarget.name || 'このユーザー'}」を退会させますか？\n会員区分は解除され、一覧に表示されなくなります（過去の予約・売上履歴は保持されます）。`)) return;
    setEditSaving(true);
    try {
      await adminApi.deleteUser(editTarget.id);
      setEditUsers((prev) => prev.filter((u) => u.id !== editTarget.id));
      setEditTarget(null);
      load();
      alert('退会処理が完了しました');
    } catch (e) {
      alert(e instanceof Error ? e.message : '退会処理に失敗しました');
    } finally {
      setEditSaving(false);
    }
  };

  // タブ表示時に会員一覧を自動取得（検索前でも一覧が見えるように）
  React.useEffect(() => {
    handleEditSearch('');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // フォームを開いた時に全ユーザーを自動取得
  React.useEffect(() => {
    if (showAssignForm) {
      handleSearchUsers('');
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showAssignForm]);

  const handleAssignSelf = async () => {
    if (!assignForm.memberTypeId) {
      alert('先に会員種別を選択してください');
      return;
    }
    if (!confirm('管理者(自分)にこの会員区分を付与しますか？')) return;
    try {
      await adminApi.assignSelfMembership({
        memberTypeId: assignForm.memberTypeId,
        startDate: assignForm.startDate || null,
        endDate: assignForm.endDate || null,
      });
      setShowAssignForm(false);
      setAssignForm({ userId: '', lineUserId: '', displayName: '', memberTypeId: '', startDate: '', endDate: '' });
      setUsers([]);
      setSearch('');
      load();
    } catch (e) {
      console.error(e);
      alert('付与に失敗しました');
    }
  };

  const handleCreateType = async () => {
    try {
      if (editingTypeId) {
        await adminApi.updateMemberType(editingTypeId, typeForm);
      } else {
        await adminApi.createMemberType(typeForm);
      }
    } catch (e) {
      alert(e instanceof Error ? e.message : '保存に失敗しました');
      return;
    }
    setShowTypeForm(false);
    setEditingTypeId(null);
    setTypeForm(emptyTypeForm);
    load();
  };

  // 会員区分の編集（名称・割引・月額・並び順）。区分の id は変えないので、付けている会員はそのまま
  const handleEditType = (m: MemberType) => {
    setTypeForm({
      code: m.code || '',
      name: m.name || '',
      description: m.description || '',
      gymDiscountType: (m.gymDiscountType || m.discountType || 'NONE') as DiscountType,
      gymDiscountValue: Number(m.gymDiscountValue ?? m.discountValue ?? 0),
      trainingDiscountType: (m.trainingDiscountType || m.discountType || 'NONE') as DiscountType,
      trainingDiscountValue: Number(m.trainingDiscountValue ?? m.discountValue ?? 0),
      sharedDiscountType: (m.sharedDiscountType || '') as DiscountType | '',
      sharedDiscountValue: Number(m.sharedDiscountValue || 0),
      monthlyFee: Number(m.monthlyFee || 0),
      monthlyCoversTraining: !!m.monthlyCoversTraining,
      sortOrder: Number(m.sortOrder || 0),
    });
    setEditingTypeId(m.id);
    setShowTypeForm(true);
    setTimeout(() => document.getElementById('member-type-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  };

  const handleDeleteType = async (id: string) => {
    if (!confirm('削除しますか？')) return;
    await adminApi.deleteMemberType(id);
    load();
  };

  const handleToggleType = async (m: MemberType) => {
    await adminApi.updateMemberType(m.id, { isActive: !m.isActive });
    load();
  };

  // 月額のある会員区分を、アプリから申し込めるようにする／止める
  const handleToggleSelfSignup = async (m: MemberType) => {
    const message = m.selfSignup
      ? `「${m.name}」のアプリからの新しい申込みを止めます。すでに申し込んだ会員の毎月の決済は続きます。よろしいですか？`
      : `「${m.name}」を、アプリから申し込めるようにします。\n申し込んだ人には、月額 ¥${(m.monthlyFee || 0).toLocaleString()} を申込み日と毎月の同じ日に、カードで自動決済します。よろしいですか？`;
    if (!confirm(message)) return;
    await adminApi.updateMemberType(m.id, { selfSignup: !m.selfSignup });
    load();
  };

  const handleAssign = async () => {
    if (!assignForm.lineUserId || !assignForm.memberTypeId) return;
    await adminApi.assignMembership({
      lineUserId: assignForm.lineUserId,
      userId: assignForm.userId,
      displayName: assignForm.displayName,
      memberTypeId: assignForm.memberTypeId,
      startDate: assignForm.startDate || null,
      endDate: assignForm.endDate || null,
    });
    setShowAssignForm(false);
    setAssignForm({ userId: '', lineUserId: '', displayName: '', memberTypeId: '', startDate: '', endDate: '' });
    setUsers([]);
    setSearch('');
    load();
  };

  const handleRevoke = async (id: string) => {
    if (!confirm('この会員区分を解除しますか？')) return;
    await adminApi.revokeMembership(id);
    load();
  };

  // クイック登録（要件に沿った既定値）
  const handleSeedDefaults = async () => {
    if (!confirm('5種類の会員区分を一括登録しますか？（既存と重複する場合は手動で削除してください）')) return;
    const seeds: Array<Partial<MemberType>> = [
      {
        code: 'GENERAL', name: '一般', description: '体育館・ジム 通常料金',
        gymDiscountType: 'NONE', gymDiscountValue: 0,
        trainingDiscountType: 'NONE', trainingDiscountValue: 0,
        monthlyFee: 0, sortOrder: 1,
      },
      {
        code: 'STAFF', name: '社員', description: '体育館 50%OFF / ジム 相席プラン無料',
        gymDiscountType: 'PERCENTAGE', gymDiscountValue: 50,
        trainingDiscountType: 'NONE', trainingDiscountValue: 0,
        sharedDiscountType: 'FREE', sharedDiscountValue: 0,
        monthlyFee: 0, sortOrder: 2,
      },
      {
        code: 'S-01', name: 'S-01（定期）', description: '体育館・ジム ¥275/h OFF',
        gymDiscountType: 'FIXED_PER_HOUR', gymDiscountValue: 275,
        trainingDiscountType: 'FIXED_PER_HOUR', trainingDiscountValue: 275,
        monthlyFee: 0, sortOrder: 3,
      },
      {
        code: 'TR-01', name: 'TR-01（定期）', description: '体育館 通常料金 / ジム 25%OFF',
        gymDiscountType: 'NONE', gymDiscountValue: 0,
        trainingDiscountType: 'PERCENTAGE', trainingDiscountValue: 25,
        monthlyFee: 0, sortOrder: 5,
      },
      {
        code: 'STUDENT', name: '学生会員', description: '月額¥3,630でジム無料 / 体育館 通常料金',
        gymDiscountType: 'NONE', gymDiscountValue: 0,
        trainingDiscountType: 'FREE', trainingDiscountValue: 0,
        monthlyFee: 3630, monthlyCoversTraining: true, sortOrder: 6,
      },
    ];
    for (const s of seeds) {
      await adminApi.createMemberType(s);
    }
    load();
  };

  if (isLoading) return <Loading text="読み込み中..." />;

  return (
    <div className="space-y-6">
      {/* 会員検索・情報の編集（最上部: 一番よく使う操作） */}
      <section className="bg-white rounded-2xl shadow-card border border-gray-100 p-4">
        <h3 className="font-bold text-gray-900 flex items-center gap-2 mb-1">
          <FiSearch className="w-4 h-4 text-primary-500" />
          会員検索・情報の編集
        </h3>
        <p className="text-xs text-gray-500 mb-3">
          氏名・電話番号・会員番号などの登録情報の変更、会員区分の変更、退会処理ができます。
        </p>
        <div className="flex gap-2">
          <input
            placeholder="氏名・会員番号・LINE IDで検索（空欄で全件）"
            value={editSearch}
            onChange={(e) => setEditSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleEditSearch()}
            className="flex-1 px-3 py-2 border rounded-lg text-sm"
          />
          <button onClick={() => handleEditSearch()} className="px-3 py-2 bg-primary-500 text-white rounded-lg text-sm flex items-center gap-1">
            <FiSearch className="w-4 h-4" />
          </button>
        </div>
        {/* 会員区分で絞り込み（押すとその区分の会員だけ出る） */}
        {editUsers.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {[{ id: '', name: 'すべて' }, ...memberTypes.filter((t) => t.isActive !== false).map((t) => ({ id: t.id, name: t.name })), { id: 'NONE', name: '区分なし' }].map((t) => {
              const count = t.id === ''
                ? editUsers.length
                : editUsers.filter((u) => {
                    const cur = findCurrentMembership(u);
                    return t.id === 'NONE' ? !cur : cur?.memberTypeId === t.id;
                  }).length;
              if (t.id !== '' && count === 0) return null;
              const on = editTypeFilter === t.id;
              return (
                <button
                  key={t.id || 'all'}
                  onClick={() => setEditTypeFilter(t.id)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold border-2 ${on ? 'bg-primary-500 border-primary-500 text-white' : 'bg-white border-primary-200 text-primary-700'}`}
                >
                  {t.name}（{count}）
                </button>
              );
            })}
          </div>
        )}
        {editUsers.length > 0 && (
          <div className="mt-3 max-h-96 overflow-y-auto border rounded-lg divide-y">
            {editUsers.filter((u) => {
              if (!editTypeFilter) return true;
              const cur = findCurrentMembership(u);
              return editTypeFilter === 'NONE' ? !cur : cur?.memberTypeId === editTypeFilter;
            }).map((u) => {
              const current = findCurrentMembership(u);
              return (
                <div key={u.id} className="px-3 py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-900 truncate">{u.displayName || u.name || '(名前なし)'}</p>
                    <p className="text-[10px] text-gray-400 truncate">
                      {[u.customerNumber && `会員番号:${u.customerNumber}`, u.mobile || u.phone, current?.memberTypeName]
                        .filter(Boolean).join(' / ') || u.lineUserId || 'LINE未連携'}
                    </p>
                  </div>
                  <button
                    onClick={() => openEditUser(u)}
                    className="flex-shrink-0 px-3 py-1.5 rounded-lg border-2 border-primary-300 text-primary-700 text-xs font-semibold"
                  >
                    編集
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Labora CSVインポート */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-bold text-primary-800 flex items-center gap-2">
            <span className="w-1 h-5 bg-gradient-to-b from-primary-500 to-primary-300 rounded-full"></span>
            Labora顧客CSVインポート
          </h3>
        </div>
        <div className="bg-white p-4 rounded-2xl shadow-card border border-gray-100 space-y-3">
          <p className="text-xs text-gray-600 leading-relaxed">
            Laboraからエクスポートした顧客CSVを取り込みます。電話番号で既存ユーザーと突合し、未登録は仮ユーザーとして作成、顧客タイプに応じて会員種別を自動付与します。<br />
            <span className="text-gray-400">マッピング: 通常会員・ビジター→一般 / その他・TR-00→社員 / S-01→S-01 / TR-01→TR-01 / 学生会員→STUDENT</span>
          </p>
          <input
            type="file" accept=".csv,text/csv"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) handleCsvFile(f); }}
            className="text-xs w-full"
          />
          {importPreview && (
            <div className="bg-gray-50 rounded-lg p-3 space-y-2">
              <p className="text-xs font-semibold">プレビュー: 合計 {importPreview.rows.length} 件</p>
              <div className="grid grid-cols-2 gap-1 text-[11px]">
                {Object.entries(importPreview.summary).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
                  <div key={k} className="flex justify-between bg-white rounded px-2 py-1">
                    <span className="text-gray-700">{k}</span>
                    <span className="font-semibold text-primary-700">{v}件</span>
                  </div>
                ))}
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  onClick={handleImport}
                  disabled={importing}
                  className="flex-1 bg-primary-600 text-white text-xs font-semibold py-2 rounded-lg disabled:opacity-50"
                >
                  {importing ? 'インポート中...' : 'インポート実行'}
                </button>
                <button
                  onClick={() => setImportPreview(null)}
                  disabled={importing}
                  className="px-3 text-xs border rounded-lg"
                >
                  キャンセル
                </button>
              </div>
            </div>
          )}
          {importResult && (
            <div className="bg-green-50 border border-green-200 rounded-lg p-3 text-xs space-y-1">
              <p className="font-semibold text-green-800">インポート完了</p>
              <p className="text-gray-700">合計{importResult.total}件 / 新規{importResult.created} / 更新{importResult.updated} / 会員種別付与{importResult.membershipsAssigned} / スキップ{importResult.skipped}</p>
              {importResult.errors.length > 0 && (
                <details className="text-red-600">
                  <summary className="cursor-pointer">エラー {importResult.errors.length}件</summary>
                  <ul className="list-disc pl-4 mt-1">
                    {importResult.errors.map((e, i) => <li key={i}>{e}</li>)}
                  </ul>
                </details>
              )}
            </div>
          )}
        </div>
      </section>

      {/* LaBOLA 予約CSVの取り込み（定期利用の移行）と LINE 紐づけ */}
      <LaboraReservationImport />

      {/* 会員種別マスタ */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-bold text-primary-800 flex items-center gap-2">
            <span className="w-1 h-5 bg-gradient-to-b from-primary-500 to-primary-300 rounded-full"></span>
            会員種別マスタ
          </h3>
          <div className="flex gap-2">
            {memberTypes.length === 0 && (
              <button
                onClick={handleSeedDefaults}
                className="text-xs text-primary-600 font-semibold underline"
              >
                既定値で一括登録
              </button>
            )}
            <button
              onClick={() => { setShowTypeForm(!showTypeForm); setEditingTypeId(null); setTypeForm(emptyTypeForm); }}
              className="text-xs text-primary-700 font-semibold flex items-center gap-1"
            >
              <FiPlus className="w-3 h-3" /> {showTypeForm ? '閉じる' : '追加'}
            </button>
          </div>
        </div>

        {showTypeForm && (
          <div id="member-type-form" className="bg-white p-4 rounded-2xl shadow-card border border-gray-100 space-y-2 mb-3">
            {editingTypeId && (
              <p className="text-sm font-bold text-primary-700">「{typeForm.name}」を編集中（この区分の会員はそのまま。新しい料金は次の予約から）</p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <input placeholder="コード（例: S-01）" value={typeForm.code} onChange={(e) => setTypeForm({ ...typeForm, code: e.target.value })} className="px-3 py-2 border rounded-lg text-sm" />
              <input placeholder="表示名" value={typeForm.name} onChange={(e) => setTypeForm({ ...typeForm, name: e.target.value })} className="px-3 py-2 border rounded-lg text-sm" />
            </div>
            <input placeholder="説明（任意）" value={typeForm.description} onChange={(e) => setTypeForm({ ...typeForm, description: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />

            {/* 体育館（GYM）割引 */}
            <div className="border rounded-lg p-2">
              <p className="text-[11px] font-semibold text-gray-700 mb-1">体育館（GYM）の割引</p>
              <div className="grid grid-cols-2 gap-2">
                <select value={typeForm.gymDiscountType} onChange={(e) => setTypeForm({ ...typeForm, gymDiscountType: e.target.value as DiscountType })} className="px-3 py-2 border rounded-lg text-sm">
                  {(['NONE', 'PERCENTAGE', 'FIXED_PER_HOUR', 'FREE'] as DiscountType[]).map((t) => (
                    <option key={t} value={t}>{DISCOUNT_TYPE_LABEL[t]}</option>
                  ))}
                </select>
                <input
                  type="number" placeholder="割引値" value={typeForm.gymDiscountValue}
                  onChange={(e) => setTypeForm({ ...typeForm, gymDiscountValue: Number(e.target.value) })}
                  className="w-full px-3 py-2 border rounded-lg text-sm"
                  disabled={typeForm.gymDiscountType === 'NONE' || typeForm.gymDiscountType === 'FREE'}
                />
              </div>
            </div>

            {/* ジム（TRAINING）割引 */}
            <div className="border rounded-lg p-2">
              <p className="text-[11px] font-semibold text-gray-700 mb-1">ジム（TRAINING）の割引</p>
              <div className="grid grid-cols-2 gap-2">
                <select value={typeForm.trainingDiscountType} onChange={(e) => setTypeForm({ ...typeForm, trainingDiscountType: e.target.value as DiscountType })} className="px-3 py-2 border rounded-lg text-sm">
                  {(['NONE', 'PERCENTAGE', 'FIXED_PER_HOUR', 'FREE'] as DiscountType[]).map((t) => (
                    <option key={t} value={t}>{DISCOUNT_TYPE_LABEL[t]}</option>
                  ))}
                </select>
                <input
                  type="number" placeholder="割引値" value={typeForm.trainingDiscountValue}
                  onChange={(e) => setTypeForm({ ...typeForm, trainingDiscountValue: Number(e.target.value) })}
                  className="w-full px-3 py-2 border rounded-lg text-sm"
                  disabled={typeForm.trainingDiscountType === 'NONE' || typeForm.trainingDiscountType === 'FREE'}
                />
              </div>
              <label className="flex items-center gap-1 text-[11px] mt-1 text-gray-600">
                <input
                  type="checkbox" checked={typeForm.monthlyCoversTraining}
                  onChange={(e) => setTypeForm({ ...typeForm, monthlyCoversTraining: e.target.checked })}
                />
                月額契約中はジム利用を無料にする（STUDENT用）
              </label>
            </div>

            {/* 相席プランだけの割引 */}
            <div className="border rounded-lg p-2">
              <p className="text-sm font-semibold text-gray-700 mb-1">ジムの相席プランだけの割引</p>
              <div className="grid grid-cols-2 gap-2">
                <select value={typeForm.sharedDiscountType} onChange={(e) => setTypeForm({ ...typeForm, sharedDiscountType: e.target.value as DiscountType | '' })} className="px-3 py-2 border rounded-lg text-sm">
                  <option value="">ジムと同じ</option>
                  {(['NONE', 'PERCENTAGE', 'FIXED_PER_HOUR', 'FREE'] as DiscountType[]).map((t) => (
                    <option key={t} value={t}>{DISCOUNT_TYPE_LABEL[t]}</option>
                  ))}
                </select>
                <input
                  type="number" placeholder="割引値" value={typeForm.sharedDiscountValue}
                  onChange={(e) => setTypeForm({ ...typeForm, sharedDiscountValue: Number(e.target.value) })}
                  className="w-full px-3 py-2 border rounded-lg text-sm"
                  disabled={typeForm.sharedDiscountType !== 'PERCENTAGE' && typeForm.sharedDiscountType !== 'FIXED_PER_HOUR'}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-gray-400">月額（円）</label>
                <input type="number" value={typeForm.monthlyFee} onChange={(e) => setTypeForm({ ...typeForm, monthlyFee: Number(e.target.value) })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </div>
              <div>
                <label className="text-[10px] text-gray-400">並び順</label>
                <input type="number" value={typeForm.sortOrder} onChange={(e) => setTypeForm({ ...typeForm, sortOrder: Number(e.target.value) })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </div>
            </div>
            <Button fullWidth onClick={handleCreateType} disabled={!typeForm.code || !typeForm.name}>{editingTypeId ? '保存' : '作成'}</Button>
          </div>
        )}

        <div className="space-y-2">
          {memberTypes.length === 0 ? (
            <p className="text-center text-gray-400 py-4 text-sm">会員種別が登録されていません</p>
          ) : memberTypes.map((m) => (
            <div key={m.id} className={clsx('bg-white p-3 rounded-xl border flex items-center justify-between', m.isActive ? 'border-gray-100' : 'border-gray-200 opacity-60')}>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-gray-900">{m.name}</span>
                  <span className="text-[10px] text-gray-400">[{m.code}]</span>
                </div>
                <p className="text-xs text-primary-600 font-semibold mt-0.5">{formatDiscount(m)}</p>
                {m.monthlyFee ? <p className="text-[10px] text-gray-500">月額¥{m.monthlyFee.toLocaleString()}</p> : null}
                {m.description && <p className="text-[10px] text-gray-400 mt-0.5">{m.description}</p>}
                {m.monthlyFee ? (
                  <div className="mt-2">
                    <p className="text-sm text-gray-700">
                      アプリからの申込み（カードで毎月自動決済）: {m.selfSignup ? '受付中' : '受け付けていない'}
                    </p>
                    <button
                      onClick={() => handleToggleSelfSignup(m)}
                      className={clsx(
                        'mt-1 min-h-[44px] px-4 py-2 rounded-lg text-sm font-bold text-white shadow-[0_3px_0_rgba(0,0,0,0.2)] active:translate-y-[2px] active:shadow-none transition',
                        m.selfSignup ? 'bg-gray-500' : 'bg-primary-500'
                      )}
                    >
                      {m.selfSignup ? '申込みの受付を止める' : '申込みを受け付ける'}
                    </button>
                  </div>
                ) : null}
              </div>
              <div className="flex items-center gap-1">
                <button onClick={() => handleEditType(m)} className="text-xs text-primary-700 font-semibold px-2 min-h-[44px]">
                  編集
                </button>
                <button onClick={() => handleToggleType(m)} className="text-xs text-primary-500 px-2">
                  {m.isActive ? '無効化' : '有効化'}
                </button>
                <button onClick={() => handleDeleteType(m.id)} className="p-2 text-red-400 hover:text-red-600">
                  <FiTrash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ユーザーへの会員区分付与 */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-bold text-primary-800 flex items-center gap-2">
            <span className="w-1 h-5 bg-gradient-to-b from-primary-500 to-primary-300 rounded-full"></span>
            会員登録一覧
          </h3>
          <button
            onClick={() => setShowAssignForm(!showAssignForm)}
            className="text-xs text-primary-700 font-semibold flex items-center gap-1"
          >
            <FiPlus className="w-3 h-3" /> {showAssignForm ? '閉じる' : '会員を付与'}
          </button>
        </div>

        {showAssignForm && (
          <div className="bg-white p-4 rounded-2xl shadow-card border border-gray-100 space-y-3 mb-3">
            {/* ユーザー検索 */}
            <div>
              <label className="text-xs text-gray-500">ユーザー検索（表示名 or LINEユーザーID）</label>
              <div className="flex gap-2 mt-1">
                <input
                  placeholder="表示名で検索" value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="flex-1 px-3 py-2 border rounded-lg text-sm"
                />
                <button onClick={() => handleSearchUsers()} className="px-3 py-2 bg-primary-500 text-white rounded-lg text-sm flex items-center gap-1">
                  <FiSearch className="w-4 h-4" />
                </button>
              </div>
              {users.length > 0 && (
                <div className="mt-2 max-h-48 overflow-y-auto border rounded-lg divide-y">
                  {users.map((u) => (
                    <button
                      key={u.id}
                      onClick={() => setAssignForm({ ...assignForm, userId: u.id, lineUserId: u.lineUserId, displayName: u.displayName })}
                      className={clsx(
                        'w-full px-3 py-2 text-left text-sm hover:bg-sky-50',
                        assignForm.lineUserId === u.lineUserId && 'bg-sky-50 font-semibold'
                      )}
                    >
                      <div className="text-gray-900">{u.displayName}</div>
                      <div className="text-[10px] text-gray-400 truncate">{u.lineUserId}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {assignForm.lineUserId && (
              <div className="p-2 bg-sky-50 rounded-lg text-xs">
                <span className="text-gray-500">対象:</span> <span className="font-semibold text-primary-700">{assignForm.displayName}</span>
              </div>
            )}

            {/* 会員種別選択 */}
            <div>
              <label className="text-xs text-gray-500">会員種別</label>
              <select
                value={assignForm.memberTypeId}
                onChange={(e) => setAssignForm({ ...assignForm, memberTypeId: e.target.value })}
                className="w-full mt-1 px-3 py-2 border rounded-lg text-sm"
              >
                <option value="">選択してください</option>
                {memberTypes.filter((m) => m.isActive).map((m) => (
                  <option key={m.id} value={m.id}>{m.name}（{formatDiscount(m)}）</option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-gray-400">開始日（任意）</label>
                <input type="date" value={assignForm.startDate} onChange={(e) => setAssignForm({ ...assignForm, startDate: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </div>
              <div>
                <label className="text-[10px] text-gray-400">終了日（任意）</label>
                <input type="date" value={assignForm.endDate} onChange={(e) => setAssignForm({ ...assignForm, endDate: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </div>
            </div>

            <Button fullWidth onClick={handleAssign} disabled={!assignForm.lineUserId || !assignForm.memberTypeId}>
              この内容で付与
            </Button>
            <button
              onClick={handleAssignSelf}
              disabled={!assignForm.memberTypeId}
              className="w-full mt-2 py-2 rounded-xl border-2 border-primary-300 text-primary-700 text-sm font-semibold disabled:opacity-40"
            >
              自分(管理者)に付与（テスト用）
            </button>
            <p className="text-[10px] text-gray-400 mt-2 text-center">
              ※ ユーザーが見つからない場合は、対象の方が一度ミニアプリを開く必要があります
            </p>
          </div>
        )}

        {/* 会員区分ごとにグルーピング。区分をタップするとその区分の会員一覧を表示 */}
        <div className="space-y-2">
          {memberships.length === 0 ? (
            <p className="text-center text-gray-400 py-4 text-sm">会員登録がありません</p>
          ) : (
            Object.entries(
              memberships.reduce<Record<string, UserMembership[]>>((acc, m) => {
                const key = m.memberTypeName || '（区分不明）';
                (acc[key] = acc[key] || []).push(m);
                return acc;
              }, {})
            ).map(([typeName, list]) => (
              <div key={typeName} className="bg-white rounded-xl border border-gray-100 overflow-hidden">
                <button
                  onClick={() => setExpandedType(expandedType === typeName ? null : typeName)}
                  className={clsx(
                    'w-full flex items-center justify-between px-3 py-2.5 text-left',
                    expandedType === typeName ? 'bg-primary-50' : 'bg-white'
                  )}
                >
                  <span className="font-semibold text-gray-900 text-sm">{typeName}</span>
                  <span className="text-xs text-primary-600 font-semibold">
                    {list.length}名 {expandedType === typeName ? '▲' : '▼'}
                  </span>
                </button>
                {expandedType === typeName && (
                  <div className="divide-y border-t border-gray-100">
                    {[...list]
                      .sort((a, b) => (a.displayName || '').localeCompare(b.displayName || '', 'ja'))
                      .map((m) => (
                        <div key={m.id} className="px-3 py-2 flex items-center justify-between">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <FiUser className="w-3.5 h-3.5 text-gray-400" />
                              <span className="font-semibold text-gray-900 text-sm">{m.displayName || '(名前未取得)'}</span>
                            </div>
                            <p className="text-[10px] text-gray-400">
                              {(m.startDate || '指定なし')} 〜 {(m.endDate || '指定なし')}
                            </p>
                          </div>
                          <button onClick={() => handleRevoke(m.id)} className="p-2 text-red-400 hover:text-red-600">
                            <FiTrash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </section>

      {/* 会員情報編集モーダル */}
      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !editSaving && setEditTarget(null)}>
          <div className="w-full max-w-md max-h-[85vh] overflow-y-auto bg-white rounded-2xl shadow-xl p-5" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold text-gray-900 mb-4">会員情報の編集</h3>
            <div className="space-y-3">
              {([
                ['displayName', '表示名'],
                ['name', '氏名'],
                ['billingName', '請求先（定期明細の見出し）'],
                ['kana', 'フリガナ'],
                ['phone', '電話番号'],
                ['mobile', '携帯番号'],
                ['email', 'メールアドレス'],
                ['customerNumber', '会員番号'],
              ] as const).map(([key, label]) => (
                <div key={key}>
                  <label className="text-xs text-gray-500">{label}</label>
                  <input
                    value={editForm[key]}
                    onChange={(e) => setEditForm({ ...editForm, [key]: e.target.value })}
                    className="w-full mt-1 px-3 py-2 border rounded-lg text-sm"
                  />
                </div>
              ))}
              <div>
                <label className="text-xs text-gray-500">会員区分</label>
                <select
                  value={editForm.memberTypeId}
                  onChange={(e) => setEditForm({ ...editForm, memberTypeId: e.target.value })}
                  className="w-full mt-1 px-3 py-2 border rounded-lg text-sm"
                >
                  <option value="">（変更しない / 未設定）</option>
                  {memberTypes.filter((m) => m.isActive).map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
                {!editTarget.lineUserId && (
                  <p className="text-[10px] text-gray-400 mt-1">※ LINE未連携（Laboraインポート）ユーザーです。区分変更は可能ですが、LINEと紐づけるまでLINE通知は届きません</p>
                )}
              </div>
              {/* 取り込んだ会員と、本人の LINE アカウントの紐づけ */}
              {!editTarget.lineUserId ? (
                <button
                  onClick={() => { setLinkFor(editTarget); setEditTarget(null); }}
                  disabled={editSaving}
                  className="w-full py-2.5 rounded-xl border-2 border-primary-300 text-primary-700 text-sm font-semibold disabled:opacity-40"
                >
                  LINEアカウントと紐づける
                </button>
              ) : editTarget.isImported ? (
                <button
                  onClick={handleUnlinkLine}
                  disabled={editSaving}
                  className="w-full py-2.5 rounded-xl border-2 border-gray-200 text-gray-600 text-sm font-semibold disabled:opacity-40"
                >
                  LINE連携を外す（紐づけ間違いの修正用）
                </button>
              ) : null}
            </div>
            <div className="flex gap-2 mt-5">
              <button
                onClick={() => setEditTarget(null)}
                disabled={editSaving}
                className="flex-1 py-2.5 rounded-xl border-2 border-gray-200 text-gray-600 text-sm font-semibold"
              >
                キャンセル
              </button>
              <button
                onClick={handleSaveEditUser}
                disabled={editSaving}
                className="flex-1 py-2.5 rounded-xl bg-primary-500 text-white text-sm font-semibold disabled:opacity-40"
              >
                {editSaving ? '保存中...' : '保存'}
              </button>
            </div>
            <button
              onClick={handleWithdrawUser}
              disabled={editSaving}
              className="w-full mt-3 py-2.5 rounded-xl border-2 border-red-200 text-red-600 text-sm font-semibold disabled:opacity-40"
            >
              このユーザーを退会させる
            </button>
            <p className="text-[10px] text-gray-400 mt-1 text-center">
              退会すると会員区分が解除され一覧から消えます（予約・売上履歴は保持）
            </p>
          </div>
        </div>
      )}
      {linkFor && (
        <LinkLineAccountModal
          userId={linkFor.id}
          teamName={linkFor.displayName || linkFor.name || '(名前なし)'}
          onClose={() => setLinkFor(null)}
          onLinked={() => { setLinkFor(null); handleEditSearch(); }}
        />
      )}
    </div>
  );
};

// ============ クーポン管理タブ ============
const CouponsTab: React.FC = () => {
  const [coupons, setCoupons] = React.useState<Coupon[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [showForm, setShowForm] = React.useState(false);
  const emptyForm = {
    code: '',
    description: '',
    discountType: 'FIXED' as 'FIXED' | 'PERCENTAGE',
    discountValue: 500,
    locationFilter: '' as '' | 'ASP' | 'YABASE',
    validFrom: '',
    validUntil: '',
    maxUses: '',
  };
  const [form, setForm] = React.useState(emptyForm);

  const load = () => {
    adminApi.getCoupons()
      .then(setCoupons)
      .catch(console.error)
      .finally(() => setIsLoading(false));
  };

  React.useEffect(load, []);

  const handleCreate = async () => {
    try {
      await adminApi.createCoupon({
        code: form.code,
        description: form.description,
        discountType: form.discountType,
        discountValue: Number(form.discountValue),
        locationFilter: (form.locationFilter || null) as any,
        validFrom: form.validFrom || null,
        validUntil: form.validUntil || null,
        maxUses: form.maxUses ? Number(form.maxUses) : null,
        isActive: true,
      });
      setShowForm(false);
      setForm(emptyForm);
      load();
    } catch (e) {
      const msg = e instanceof Error ? e.message : '作成に失敗しました';
      alert(msg);
    }
  };

  const handleSeedTerada = async () => {
    if (!confirm('TERADA（¥500OFF テスト用）を作成しますか？')) return;
    try {
      await adminApi.createCoupon({
        code: 'TERADA',
        description: 'テスト用 ¥500OFF',
        discountType: 'FIXED',
        discountValue: 500,
        isActive: true,
      });
      load();
    } catch (e) {
      const msg = e instanceof Error ? e.message : '作成に失敗しました';
      alert(msg);
    }
  };

  const handleToggle = async (c: Coupon) => {
    await adminApi.updateCoupon(c.id, { isActive: !c.isActive });
    load();
  };

  const handleDelete = async (id: string) => {
    if (!confirm('削除しますか？')) return;
    await adminApi.deleteCoupon(id);
    load();
  };

  if (isLoading) return <Loading text="読み込み中..." />;

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <Button onClick={() => setShowForm(!showForm)}>
          <FiPlus className="w-4 h-4" /> {showForm ? '閉じる' : 'クーポン作成'}
        </Button>
        <button
          onClick={handleSeedTerada}
          className="px-4 py-2.5 rounded-xl border-2 border-primary-300 text-primary-700 text-sm font-semibold whitespace-nowrap"
        >
          TERADA¥500を追加
        </button>
      </div>

      {showForm && (
        <div className="bg-white p-5 rounded-2xl shadow-card border border-gray-100 space-y-3">
          <input
            placeholder="コード（例: TERADA）" value={form.code}
            onChange={(e) => setForm({ ...form, code: e.target.value })}
            className="w-full px-3 py-2 border rounded-lg text-sm"
          />
          <input
            placeholder="説明（任意）" value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="w-full px-3 py-2 border rounded-lg text-sm"
          />
          <div className="grid grid-cols-2 gap-2">
            <select
              value={form.discountType}
              onChange={(e) => setForm({ ...form, discountType: e.target.value as 'FIXED' | 'PERCENTAGE' })}
              className="px-3 py-2 border rounded-lg text-sm"
            >
              <option value="FIXED">固定額OFF</option>
              <option value="PERCENTAGE">％OFF</option>
            </select>
            <div>
              <input
                type="number" placeholder="割引値" value={form.discountValue}
                onChange={(e) => setForm({ ...form, discountValue: Number(e.target.value) })}
                className="w-full px-3 py-2 border rounded-lg text-sm"
              />
              <p className="text-[10px] text-gray-400 mt-0.5">
                {form.discountType === 'FIXED' ? '円' : '%'}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <select
              value={form.locationFilter}
              onChange={(e) => setForm({ ...form, locationFilter: e.target.value as typeof form.locationFilter })}
              className="px-3 py-2 border rounded-lg text-sm"
            >
              <option value="">全拠点</option>
              <option value="ASP">ASPのみ</option>
              <option value="YABASE">やばせのみ</option>
            </select>
            <input
              type="number" placeholder="使用回数上限（任意）" value={form.maxUses}
              onChange={(e) => setForm({ ...form, maxUses: e.target.value })}
              className="px-3 py-2 border rounded-lg text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[10px] text-gray-400">有効開始日（任意）</label>
              <input type="date" value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </div>
            <div>
              <label className="text-[10px] text-gray-400">有効終了日（任意）</label>
              <input type="date" value={form.validUntil} onChange={(e) => setForm({ ...form, validUntil: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </div>
          </div>
          <Button fullWidth onClick={handleCreate} disabled={!form.code || !form.discountValue}>作成</Button>
        </div>
      )}

      {coupons.length === 0 && !showForm && (
        <p className="text-center text-gray-400 py-8 text-sm">クーポンがありません</p>
      )}

      {coupons.map((c) => (
        <div
          key={c.id}
          className={clsx(
            'bg-white p-4 rounded-2xl shadow-card border',
            c.isActive ? 'border-gray-100' : 'border-gray-200 opacity-60'
          )}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap mb-1">
                <span className="font-mono font-bold text-primary-700">{c.code}</span>
                <span className="text-xs px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold">
                  {c.discountType === 'PERCENTAGE'
                    ? `${c.discountValue}%OFF`
                    : `¥${c.discountValue.toLocaleString()} OFF`}
                </span>
                {c.locationFilter && (
                  <span className="text-[10px] px-2 py-0.5 rounded bg-gray-100 text-gray-600">
                    {c.locationFilter === 'ASP' ? 'ASP' : 'やばせ'}限定
                  </span>
                )}
                {!c.isActive && (
                  <span className="text-[10px] px-2 py-0.5 rounded bg-gray-100 text-gray-500">無効</span>
                )}
              </div>
              {c.description && <p className="text-xs text-gray-600">{c.description}</p>}
              <div className="text-[10px] text-gray-400 mt-1 space-x-2">
                {(c.validFrom || c.validUntil) && (
                  <span>期間: {c.validFrom || '指定なし'}〜{c.validUntil || '指定なし'}</span>
                )}
                {c.maxUses ? <span>使用 {c.usedCount || 0}/{c.maxUses}</span> : null}
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <button onClick={() => handleToggle(c)} className="text-xs text-primary-500 px-2">
                {c.isActive ? '無効化' : '有効化'}
              </button>
              <button onClick={() => handleDelete(c.id)} className="p-2 text-red-400 hover:text-red-600">
                <FiTrash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
};

// ============ メインの管理画面 ============
export const AdminPage: React.FC = () => {
  const [activeTab, setActiveTab] = React.useState<Tab>('calendar');
  const navigate = useNavigate();
  const { loaded, isAdmin } = useUserStore();

  // 管理画面は情報量が多いので、利用者画面用の大きめの文字設定（html 17px・広い行間）を外す
  React.useEffect(() => {
    document.documentElement.classList.add('admin-mode');
    return () => document.documentElement.classList.remove('admin-mode');
  }, []);

  // 管理者以外は利用者画面へ戻す（API 側も ADMIN_LINE_USER_IDS で 403 を返すが、画面でも隠す）
  React.useEffect(() => {
    if (loaded && !isAdmin) navigate('/', { replace: true });
  }, [loaded, isAdmin, navigate]);

  if (!loaded) {
    return <Loading fullScreen text="確認中..." />;
  }
  if (!isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 text-center">
        <div>
          <p className="text-gray-700 font-semibold">この画面は管理者専用です</p>
          <p className="text-sm text-gray-500 mt-2">利用者画面に戻ります</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-sky-50 via-white to-white">
      <Header title="管理画面" showBack onBack={() => navigate('/')} />

      {/* モード表示バー: 管理者モード中であることを明示し、利用者画面へワンタップで戻れる */}
      <div className="sticky top-14 z-40 bg-gray-900 text-white px-4 py-2 flex items-center justify-between">
        <span className="text-xs font-semibold tracking-wide">
          <span className="inline-block w-2 h-2 rounded-full bg-amber-300 mr-2 align-middle" />
          管理者モード
        </span>
        <button
          onClick={() => navigate('/')}
          className="text-xs font-semibold bg-white/10 hover:bg-white/20 rounded-lg px-3 py-1.5 transition-colors"
        >
          利用者画面へ
        </button>
      </div>

      <main className="p-4 pb-8">
        {/* タブ切り替え */}
        <div className="grid grid-cols-4 gap-1 bg-gray-100 rounded-xl p-1 mb-6">
          {([
            { key: 'calendar', icon: FiGrid, label: 'カレンダー' },
            { key: 'events', icon: FiCalendar, label: 'イベント' },
            { key: 'sales', icon: FiBarChart2, label: '売上' },
            { key: 'announcements', icon: FiBell, label: 'お知らせ' },
            { key: 'members', icon: FiUser, label: '会員' },
            { key: 'coupons', icon: FiTag, label: 'クーポン' },
            { key: 'notifications', icon: FiBell, label: '通知設定' },
            { key: 'facilities', icon: FiMapPin, label: '施設' },
            { key: 'pricing', icon: FiDollarSign, label: '料金' },
            { key: 'staff', icon: FiKey, label: 'スタッフ入館' },
            { key: 'admins', icon: FiShield, label: '管理者' },
          ] as const).map(({ key, icon: Icon, label }) => (
            <button
              key={key}
              onClick={() => setActiveTab(key)}
              className={clsx(
                'py-2.5 rounded-lg text-[10px] font-semibold transition-all flex flex-col items-center justify-center gap-0.5',
                activeTab === key
                  ? 'bg-white text-primary-700 shadow-sm'
                  : 'text-gray-500 hover:text-gray-700'
              )}
            >
              <Icon className="w-4 h-4" />
              {label}
            </button>
          ))}
        </div>

        {activeTab === 'calendar' && <CalendarTab />}
        {activeTab === 'events' && <EventsTab />}
        {activeTab === 'sales' && <SalesTab />}
        {activeTab === 'announcements' && <AnnouncementsTab />}
        {activeTab === 'members' && <MembersTab />}
        {activeTab === 'coupons' && <CouponsTab />}
        {activeTab === 'notifications' && <NotificationSettingsTab />}
        {activeTab === 'facilities' && <FacilityProfilesTab />}
        {activeTab === 'pricing' && <PricingTab />}
        {activeTab === 'staff' && <StaffAccessTab />}
        {activeTab === 'admins' && <AdminUsersTab />}
      </main>
    </div>
  );
};
