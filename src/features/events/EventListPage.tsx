import React from 'react';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import { ja } from 'date-fns/locale';
import { FiMapPin, FiUsers, FiClock, FiChevronRight } from 'react-icons/fi';
import { ILLUST } from '../../lib/illust';
import { Header } from '../../components/common/Header';
import { Loading } from '../../components/common/Loading';
import { eventApi, Event } from '../../lib/api';
import { getLocationName } from '../../lib/locations';

export const EventListPage: React.FC = () => {
  const navigate = useNavigate();
  const [events, setEvents] = React.useState<Event[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);

  React.useEffect(() => {
    eventApi.getAll()
      .then(setEvents)
      .catch(console.error)
      .finally(() => setIsLoading(false));
  }, []);

  if (isLoading) return <Loading fullScreen text="読み込み中..." />;

  const upcomingEvents = events.filter((e) => new Date(e.date) >= new Date(new Date().toDateString()));

  return (
    <div className="min-h-screen bg-[#f2f7fc]">
      <Header title="イベント" showBack />

      <main className="px-4 pt-4 pb-10">
        <img src={ILLUST.event} alt="" className="w-full aspect-[3/2] object-cover rounded-3xl mb-5" />
        {upcomingEvents.length === 0 ? (
          <p className="text-center py-8 font-bold text-ink-mute">いまは予定がありません</p>
        ) : (
          <div className="space-y-3">
            {upcomingEvents.map((event) => {
              const d = new Date(event.date);
              const full = event.capacity > 0 && event.currentCount >= event.capacity;
              return (
                <button
                  key={event.id}
                  onClick={() => navigate(`/events/${event.id}`, { state: { event } })}
                  className="tap-card overflow-hidden flex items-stretch"
                >
                  <div className="w-24 flex-shrink-0 bg-sun-50 flex flex-col items-center justify-center py-3">
                    <span className="text-[0.8rem] font-bold text-sun-700">{format(d, 'M月', { locale: ja })}</span>
                    <span className="text-[2rem] font-extrabold text-sun-600 leading-none">{format(d, 'd')}</span>
                    <span className="text-[0.8rem] font-bold text-sun-700">{format(d, '(E)', { locale: ja })}</span>
                  </div>
                  <div className="flex-1 min-w-0 p-3">
                    <p className="font-extrabold text-ink leading-snug">{event.title}</p>
                    <p className="flex items-center gap-1.5 text-[0.86rem] text-ink-soft">
                      <FiClock className="w-4 h-4 text-primary-400" />
                      {event.startTime} 〜 {event.endTime}
                    </p>
                    <p className="flex items-center gap-1.5 text-[0.86rem] text-ink-soft truncate">
                      <FiMapPin className="w-4 h-4 text-primary-400" />
                      {getLocationName(event.location)}
                    </p>
                    <div className="flex items-center justify-between mt-0.5">
                      {event.capacity > 0 ? (
                        <span className={full ? 'inline-flex items-center gap-1 text-[0.86rem] font-extrabold text-red-500' : 'inline-flex items-center gap-1 text-[0.86rem] text-ink-soft'}>
                          <FiUsers className="w-4 h-4" />
                          {full ? '満員' : `${event.currentCount}/${event.capacity}名`}
                        </span>
                      ) : <span />}
                      <span className="font-extrabold text-primary-600">
                        {event.price > 0 ? `¥${event.price.toLocaleString()}` : '無料'}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center pr-2">
                    <FiChevronRight className="w-6 h-6 text-primary-400" />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
};
