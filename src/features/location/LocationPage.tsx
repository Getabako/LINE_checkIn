import React from 'react';
import { useNavigate } from 'react-router-dom';
import { FiMapPin, FiCalendar, FiBook, FiSettings, FiUsers, FiBell, FiAlertTriangle, FiAlertCircle, FiAward, FiCheck, FiChevronRight, FiChevronDown, FiArrowRight, FiCreditCard, FiKey, FiList } from 'react-icons/fi';
import { FaBasketballBall, FaDumbbell } from 'react-icons/fa';
import { format } from 'date-fns';
import { ja } from 'date-fns/locale';
import { Header } from '../../components/common/Header';
import { Button } from '../../components/common/Button';
import { useCheckinStore } from '../../stores/checkinStore';
import { useUserStore } from '../../stores/userStore';
import { mergeLocations, getLocationName, LOCATION_FACILITIES } from '../../lib/locations';
import { ILLUST, stripEmoji } from '../../lib/illust';
import { LocationId, Event, Announcement, MemberType, UserMembership, FacilityProfiles, eventApi, announcementApi, membershipApi, facilityApi } from '../../lib/api';
import clsx from 'clsx';

const fmtD = (type: string | undefined, value: number | undefined): string => {
  if (!type || type === 'NONE') return '';
  if (type === 'FREE') return '無料';
  if (type === 'PERCENTAGE') return `${value || 0}%OFF`;
  if (type === 'FIXED_PER_HOUR') return `¥${(value || 0).toLocaleString()}/h OFF`;
  return '';
};

const formatMemberDiscount = (mt: MemberType): string => {
  if (mt.gymDiscountType || mt.trainingDiscountType || mt.monthlyCoversTraining) {
    const g = fmtD(mt.gymDiscountType, mt.gymDiscountValue);
    const t = mt.monthlyCoversTraining ? '月額契約中無料' : fmtD(mt.trainingDiscountType, mt.trainingDiscountValue);
    if (!g && !t) return '';
    if (g === t) return g;
    return `体育館 ${g || '通常'} / ジム ${t || '通常'}`;
  }
  const t = mt.discountType || (mt.discounts ? 'FIXED_PER_HOUR' : 'NONE');
  return fmtD(t, mt.discountValue);
};

const announcementStyle = (priority: Announcement['priority']) => {
  switch (priority) {
    case 'critical':
      return { box: 'bg-red-50 border-red-200', icon: 'text-red-500', title: 'text-red-800', body: 'text-red-700', Icon: FiAlertCircle };
    case 'warning':
      return { box: 'bg-amber-50 border-amber-200', icon: 'text-amber-500', title: 'text-amber-800', body: 'text-amber-700', Icon: FiAlertTriangle };
    default:
      return { box: 'bg-sky-50 border-sky-200', icon: 'text-sky-500', title: 'text-sky-800', body: 'text-sky-700', Icon: FiBell };
  }
};

export const LocationPage: React.FC = () => {
  const navigate = useNavigate();
  const { location, setLocation, reset } = useCheckinStore();
  const isAdmin = useUserStore((s) => s.isAdmin);
  const [events, setEvents] = React.useState<Event[]>([]);
  const [announcements, setAnnouncements] = React.useState<Announcement[]>([]);
  const [membership, setMembership] = React.useState<(UserMembership & { memberType: MemberType | null }) | null>(null);
  const [profiles, setProfiles] = React.useState<FacilityProfiles | undefined>(undefined);
  const locations = React.useMemo(() => mergeLocations(profiles), [profiles]);
  // 拠点カードの「くわしく」を開いているか（表示だけの状態）
  const [openDetail, setOpenDetail] = React.useState<Record<string, boolean>>({});

  React.useEffect(() => {
    reset();
  }, [reset]);

  React.useEffect(() => {
    // イベント・お知らせ・会員を取得（失敗しても無視）
    eventApi.getAll().then(setEvents).catch(() => setEvents([]));
    announcementApi.getPublic().then(setAnnouncements).catch(() => setAnnouncements([]));
    membershipApi.get().then((res) => setMembership(res.membership)).catch(() => setMembership(null));
    facilityApi.getProfiles().then(setProfiles).catch(() => setProfiles(undefined));
  }, []);

  const handleLocationSelect = (id: LocationId) => {
    setLocation(id);
  };

  const handleNext = () => {
    if (location) {
      navigate('/facility');
    }
  };

  const upcomingEvents = events
    .filter((e) => e.isActive && new Date(e.date) >= new Date(new Date().setHours(0, 0, 0, 0)))
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
    .slice(0, 3);


  return (
    <div className="min-h-screen bg-[#f2f7fc]">
      <Header title="みんなの体育館" logo />

      <main className="px-4 pt-4 pb-32">
        {/* ヒーロー: 絵と 3 ステップで「何ができるか・どう使うか」を伝える */}
        <section className="box overflow-hidden mb-5 animate-fade-in-up">
          <div className="relative">
            <img src={ILLUST.hero} alt="" className="w-full aspect-[1536/724] object-cover" />
            <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-white to-transparent" />
          </div>
          <div className="px-4 pb-4 -mt-2 relative">
            <h2 className="text-[1.35rem] font-extrabold text-ink text-center">
              スマホで予約、<span className="text-primary-500">番号で入館</span>
            </h2>
            <ol className="mt-3 grid grid-cols-[1fr_auto_1fr_auto_1fr] items-center gap-1 text-center">
              {[
                { Icon: FiCalendar, label: '予約' },
                { Icon: FiCreditCard, label: '支払い' },
                { Icon: FiKey, label: '入館' },
              ].map((s, i) => (
                <React.Fragment key={s.label}>
                  {i > 0 && <FiChevronRight className="w-5 h-5 text-primary-300" />}
                  <li className="flex flex-col items-center">
                    <span className="w-12 h-12 rounded-2xl bg-primary-50 text-primary-500 flex items-center justify-center">
                      <s.Icon className="w-6 h-6" />
                    </span>
                    <span className="mt-1 text-[0.86rem] font-bold text-ink-soft">{s.label}</span>
                  </li>
                </React.Fragment>
              ))}
            </ol>
          </div>
        </section>

        {/* クイックナビ（押せる） */}
        <div className="grid grid-cols-3 gap-3 mb-6 animate-fade-in-up">
          <button
            onClick={() => {
              document.getElementById('location-select')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
            className="btn-blue flex-col !gap-1 !min-h-[84px] !px-1"
          >
            <FiCalendar className="w-7 h-7" />
            <span className="text-[0.92rem]">予約する</span>
          </button>
          <button onClick={() => navigate('/reservations')} className="btn-white flex-col !gap-1 !min-h-[84px] !px-1">
            <FiList className="w-7 h-7" />
            <span className="text-[0.92rem]">マイ予約</span>
          </button>
          <button onClick={() => navigate('/guide')} className="btn-white flex-col !gap-1 !min-h-[84px] !px-1">
            <FiBook className="w-7 h-7" />
            <span className="text-[0.92rem]">使い方</span>
          </button>
        </div>

        {/* 会員ステータス（表示のみ） */}
        {membership?.memberType && (
          <div className="mb-5 p-4 rounded-2xl bg-sun-50 flex items-center gap-3 animate-fade-in-up">
            <div className="w-11 h-11 bg-sun-100 text-sun-600 rounded-xl flex items-center justify-center flex-shrink-0">
              <FiAward className="w-6 h-6" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-extrabold text-ink truncate">{membership.memberType.name}</p>
              {formatMemberDiscount(membership.memberType) && (
                <p className="text-[0.88rem] font-bold text-sun-700 truncate">{formatMemberDiscount(membership.memberType)}</p>
              )}
            </div>
          </div>
        )}

        {/* 施設からのお知らせ（表示のみ） */}
        {announcements.length > 0 && (
          <div className="space-y-2 mb-6 stagger-children">
            {announcements.map((a) => {
              const s = announcementStyle(a.priority);
              return (
                <div key={a.id} className={clsx('p-4 rounded-2xl flex items-start gap-3', s.box)}>
                  <s.Icon className={clsx('w-6 h-6 mt-0.5 flex-shrink-0', s.icon)} />
                  <div className="flex-1 min-w-0">
                    <p className={clsx('font-extrabold', s.title)}>
                      {a.title}
                      {a.location && (
                        <span className="ml-2 text-[0.76rem] font-bold opacity-70">
                          {a.location === 'ASP' ? 'ASP' : 'やばせ'}
                        </span>
                      )}
                    </p>
                    <p className={clsx('text-[0.92rem] mt-1 whitespace-pre-wrap leading-[1.8]', s.body)}>{a.body}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 拠点を選ぶ */}
        <h2 id="location-select" className="sec-title scroll-mt-20">
          <span className="sec-num">1</span>
          場所をえらぶ
        </h2>

        <div className="space-y-4 stagger-children">
          {locations.map((loc) => {
            const selected = location === loc.id;
            const facs = LOCATION_FACILITIES[loc.id] || [];
            const detail = [loc.description, loc.overview].filter(Boolean).map((t) => stripEmoji(t as string)).join('\n\n');
            return (
              <div key={loc.id}>
                <button
                  onClick={() => handleLocationSelect(loc.id)}
                  className={clsx('tap-card overflow-hidden', selected && 'selected')}
                  aria-pressed={selected}
                >
                  {/* 写真 */}
                  <div className="relative h-40 bg-primary-50">
                    {loc.imageUrl ? (
                      <img src={loc.imageUrl} alt={loc.name} className="w-full h-full object-cover" loading="lazy" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-primary-300">
                        <FiMapPin className="w-12 h-12" />
                      </div>
                    )}
                    {/* 選択の印 */}
                    <span
                      className={clsx(
                        'absolute top-3 right-3 w-10 h-10 rounded-full border-[3px] flex items-center justify-center',
                        selected ? 'bg-primary-500 border-white text-white' : 'bg-white/90 border-white text-transparent'
                      )}
                    >
                      <FiCheck className="w-5 h-5" />
                    </span>
                  </div>
                  <div className="p-4">
                    <h3 className="text-[1.2rem] font-extrabold text-ink leading-snug">{loc.name}</h3>
                    <p className="mt-1 flex items-center gap-1.5 text-[0.86rem] text-ink-soft">
                      <FiMapPin className="w-4 h-4 text-primary-400 flex-shrink-0" />
                      <span className="truncate">{loc.address.replace(/^秋田県/, '')}</span>
                    </p>
                    {/* この拠点で使える施設 */}
                    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
                      {facs.map((f) => (
                        <span key={f.id} className="inline-flex items-center gap-1.5 text-[0.88rem] font-bold text-primary-700">
                          {f.iconName === 'basketball' ? (
                            <FaBasketballBall className="w-4 h-4 text-sun-500" />
                          ) : (
                            <FaDumbbell className="w-4 h-4 text-sun-500" />
                          )}
                          {f.id === 'GYM' ? '体育館' : f.id === 'TRAINING_PRIVATE' ? 'ジム貸切' : 'ジム相席'}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div
                    className={clsx(
                      'px-4 py-2.5 font-extrabold flex items-center justify-center gap-1.5 text-[0.94rem]',
                      selected ? 'bg-primary-500 text-white' : 'bg-primary-50 text-primary-600'
                    )}
                  >
                    {selected ? (
                      <>
                        <FiCheck className="w-5 h-5" />
                        えらびました
                      </>
                    ) : (
                      <>
                        ここにする
                        <FiChevronRight className="w-5 h-5" />
                      </>
                    )}
                  </div>
                </button>
                {/* くわしく（説明文は開いたときだけ） */}
                {detail && (
                  <div className="mt-2">
                    <button
                      onClick={() => setOpenDetail((o) => ({ ...o, [loc.id]: !o[loc.id] }))}
                      className="w-full min-h-[44px] flex items-center justify-center gap-1 text-[0.9rem] font-bold text-primary-600"
                      aria-expanded={!!openDetail[loc.id]}
                    >
                      くわしく
                      <FiChevronDown className={clsx('w-5 h-5 transition-transform', openDetail[loc.id] && 'rotate-180')} />
                    </button>
                    {openDetail[loc.id] && (
                      <p className="box-soft px-4 py-3 text-[0.92rem] text-ink-soft leading-[1.9] whitespace-pre-wrap">{detail}</p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* 施設間違い注意（表示のみ） */}
        <div className="mt-4 px-4 py-3 bg-sun-50 rounded-2xl flex items-center gap-3">
          <FiAlertTriangle className="w-6 h-6 text-sun-600 flex-shrink-0" />
          <p className="text-[0.92rem] text-sun-700 font-bold leading-[1.7]">ASP と やばせ は別の場所です</p>
        </div>

        {/* 開催予定のイベント */}
        {upcomingEvents.length > 0 && (
          <section className="mt-10">
            <div className="flex items-center justify-between mb-3">
              <h2 className="sec-title !mb-0">
                <span className="sec-num">
                  <FiCalendar className="w-4 h-4" />
                </span>
                イベント
              </h2>
              <button onClick={() => navigate('/events')} className="btn-white btn-sm">
                すべて
                <FiArrowRight className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 stagger-children">
              {upcomingEvents.map((event) => {
                const d = new Date(event.date);
                return (
                  <button key={event.id} onClick={() => navigate(`/events/${event.id}`)} className="tap-card overflow-hidden flex items-stretch">
                    <div className="w-24 flex-shrink-0 bg-sun-50 flex flex-col items-center justify-center py-3">
                      <span className="text-[0.8rem] font-bold text-sun-700">{format(d, 'M月', { locale: ja })}</span>
                      <span className="text-[2rem] font-extrabold text-sun-600 leading-none">{format(d, 'd')}</span>
                      <span className="text-[0.8rem] font-bold text-sun-700">{format(d, '(E)', { locale: ja })}</span>
                    </div>
                    <div className="flex-1 min-w-0 p-3 pr-2">
                      <p className="font-extrabold text-ink truncate">{event.title}</p>
                      <p className="text-[0.86rem] text-ink-soft">
                        {event.startTime}〜{event.endTime}
                      </p>
                      <div className="flex items-center gap-3 mt-0.5 text-[0.84rem] text-ink-mute">
                        <span className="inline-flex items-center gap-1 truncate">
                          <FiMapPin className="w-3.5 h-3.5" />
                          {getLocationName(event.location).replace('みんなの体育館 ', '')}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <FiUsers className="w-3.5 h-3.5" />
                          {event.currentCount}/{event.capacity}
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-col items-end justify-between p-3 pl-0">
                      <span className="font-extrabold text-primary-600">
                        {event.price > 0 ? `¥${event.price.toLocaleString()}` : '無料'}
                      </span>
                      <FiChevronRight className="w-6 h-6 text-primary-400" />
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* 管理画面リンク（管理者だけ） */}
        {isAdmin && (
          <button
            onClick={() => navigate('/admin')}
            className="btn mt-8 w-full bg-ink text-white shadow-[0_4px_0_0_#0b1520]"
          >
            <FiSettings className="w-5 h-5 text-sun-300" />
            管理者モード
          </button>
        )}

        {/* 法務リンク */}
        <div className="mt-8 pt-4 border-t border-[#e1eaf3] flex items-center justify-center gap-4 text-[0.8rem] text-ink-mute">
          <button onClick={() => navigate('/privacy')} className="underline min-h-[44px]">
            プライバシーポリシー
          </button>
          <span className="text-gray-300">|</span>
          <button onClick={() => navigate('/commerce-law')} className="underline min-h-[44px]">
            特定商取引法に基づく表記
          </button>
        </div>
      </main>

      {/* 固定フッター */}
      <div className="footer-bar animate-slide-up">
        <Button fullWidth disabled={!location} onClick={handleNext}>
          {location ? '次へ' : '場所をえらぶ'}
          {location && <FiArrowRight className="w-5 h-5" />}
        </Button>
      </div>
    </div>
  );
};
