import React from 'react';
import { useNavigate } from 'react-router-dom';
import { FaBasketballBall, FaDumbbell } from 'react-icons/fa';
import { FiClock, FiCheck, FiSun, FiMoon, FiFlag, FiUser, FiUsers, FiArrowRight } from 'react-icons/fi';
import { FaYenSign } from 'react-icons/fa';
import { FlowSteps } from '../../components/common/FlowSteps';
import { FACILITY_ILLUST } from '../../lib/illust';
import { Header } from '../../components/common/Header';
import { Button } from '../../components/common/Button';
import { useCheckinStore } from '../../stores/checkinStore';
import { mergeFacilities, getLocationName } from '../../lib/locations';
import { PRICE_TABLE } from '../../lib/price';
import { FacilityType, FacilityProfiles, PriceTable, facilityApi, priceApi } from '../../lib/api';
import clsx from 'clsx';

// 料金の 1 マス（押せない表示）
const PriceTile: React.FC<{ icon: React.ReactNode; label: string; time: string; price: number; unit: string }> = ({ icon, label, time, price, unit }) => (
  <div className="flex-1 min-w-0 rounded-2xl bg-primary-50/70 px-2 py-3 text-center">
    <div className="flex items-center justify-center gap-1 text-[0.82rem] font-bold text-ink-soft">
      {icon}
      {label}
    </div>
    <p className="mt-1 text-[1.15rem] font-extrabold text-primary-700 leading-tight">
      ¥{price.toLocaleString()}
      <span className="text-[0.72rem] font-bold text-ink-mute">{unit}</span>
    </p>
    <p className="text-[0.7rem] text-ink-mute leading-tight mt-0.5">{time}</p>
  </div>
);

export const HomePage: React.FC = () => {
  const navigate = useNavigate();
  const { location, facilityType, setFacilityType } = useCheckinStore();
  const [profiles, setProfiles] = React.useState<FacilityProfiles | undefined>(undefined);
  const [priceTable, setPriceTable] = React.useState<PriceTable | undefined>(undefined);

  React.useEffect(() => {
    if (!location) {
      navigate('/');
    }
  }, [location, navigate]);

  React.useEffect(() => {
    facilityApi.getProfiles().then(setProfiles).catch(() => setProfiles(undefined));
    priceApi.getPricePlans().then(setPriceTable).catch(() => setPriceTable(undefined));
  }, []);

  if (!location) return null;

  const facilities = mergeFacilities(location, profiles);
  const locationName = getLocationName(location);
  const locationPrices = (priceTable || PRICE_TABLE)[location];
  // 拠点別の営業開始時刻
  const openTime = location === 'ASP' ? '08:00' : '07:00';
  const dayRange = `${openTime}-17:00`;

  const handleFacilitySelect = (type: FacilityType) => {
    setFacilityType(type);
  };

  const handleNext = () => {
    if (facilityType) {
      navigate('/checkin');
    }
  };

  // カードに出す「〜円から」（料金表から一番安い 1 時間・1 人の料金）
  const minPrice = (id: FacilityType): { price: number; unit: string } | null => {
    const t = locationPrices[id];
    if (!t) return null;
    const vals = Object.values(t).flatMap((v) => Object.values(v));
    if (vals.length === 0) return null;
    return { price: Math.min(...vals), unit: id === 'TRAINING_SHARED' ? '/人' : '/時間' };
  };

  return (
    <div className="min-h-screen bg-[#f2f7fc]">
      <Header title="施設をえらぶ" subtitle={locationName} showBack />

      <main className="px-4 pt-4 pb-32">
        <FlowSteps current={2} />

        {/* 施設カード */}
        <div className="space-y-4 stagger-children">
          {facilities.map((facility) => {
            const selected = facilityType === facility.id;
            const mp = minPrice(facility.id);
            return (
              <button
                key={facility.id}
                onClick={() => handleFacilitySelect(facility.id)}
                className={clsx('tap-card overflow-hidden', selected && 'selected')}
                aria-pressed={selected}
              >
                <div className="flex items-center gap-3 p-3 pr-4">
                  <div className="w-24 h-24 flex-shrink-0 rounded-2xl bg-white overflow-hidden">
                    <img src={FACILITY_ILLUST[facility.id]} alt="" className="w-full h-full object-contain" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="text-[1.02rem] font-extrabold text-ink leading-snug whitespace-nowrap">
                      {facility.name.replace(/（.*）/, '')}
                    </h3>
                    {facility.id !== 'GYM' && (
                      <p className="mt-0.5 inline-flex items-center gap-1 text-[0.86rem] font-bold text-sun-700">
                        {facility.id === 'TRAINING_PRIVATE' ? <FiUser className="w-4 h-4" /> : <FiUsers className="w-4 h-4" />}
                        {facility.id === 'TRAINING_PRIVATE' ? '貸切' : '相席'}
                      </p>
                    )}
                    <p className="mt-0.5 flex items-center gap-1 text-[0.84rem] text-ink-soft">
                      <FiClock className="w-4 h-4 text-primary-400" />
                      {facility.operatingHours}
                    </p>
                    {mp && (
                      <p className="mt-0.5 font-extrabold text-primary-600">
                        ¥{mp.price.toLocaleString()}
                        <span className="text-[0.76rem] font-bold text-ink-mute">{mp.unit}〜</span>
                      </p>
                    )}
                  </div>
                  <span
                    className={clsx(
                      'w-9 h-9 rounded-full border-[3px] flex items-center justify-center flex-shrink-0',
                      selected ? 'bg-primary-500 border-primary-500 text-white' : 'bg-white border-[#cfdceb] text-transparent'
                    )}
                  >
                    <FiCheck className="w-5 h-5" />
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* 料金表（表示のみ） */}
        <section className="mt-8 box p-4 animate-fade-in-up">
          <h2 className="sec-title">
            <span className="sec-num">
              <FaYenSign className="w-4 h-4" />
            </span>
            料金<span className="text-[0.8rem] font-bold text-ink-mute">（税込）</span>
          </h2>
          <div className="space-y-5">
            {locationPrices.GYM && (
              <div>
                <p className="flex items-center gap-2 font-extrabold text-ink mb-2">
                  <FaBasketballBall className="w-4 h-4 text-sun-500" />
                  体育館
                </p>
                <div className="flex gap-2">
                  <PriceTile icon={<FiSun className="w-4 h-4 text-sun-500" />} label="平日昼" time={dayRange} price={locationPrices.GYM.WEEKDAY.DAYTIME} unit="/h" />
                  <PriceTile icon={<FiMoon className="w-4 h-4 text-primary-500" />} label="平日夜" time="17:00-21:00" price={locationPrices.GYM.WEEKDAY.EVENING} unit="/h" />
                  <PriceTile icon={<FiFlag className="w-4 h-4 text-red-400" />} label="土日祝" time="終日" price={locationPrices.GYM.WEEKEND.DAYTIME} unit="/h" />
                </div>
              </div>
            )}
            {(locationPrices.TRAINING_PRIVATE || locationPrices.TRAINING_SHARED) && (
              <div>
                <p className="flex items-center gap-2 font-extrabold text-ink mb-2">
                  <FaDumbbell className="w-4 h-4 text-sun-500" />
                  トレーニングルーム
                </p>
                <div className="flex gap-2">
                  {locationPrices.TRAINING_PRIVATE && (
                    <PriceTile icon={<FiUser className="w-4 h-4 text-primary-500" />} label="貸切" time={`${openTime}-21:00`} price={locationPrices.TRAINING_PRIVATE.WEEKDAY.ALLDAY} unit="/h" />
                  )}
                  {locationPrices.TRAINING_SHARED && (
                    <PriceTile icon={<FiUsers className="w-4 h-4 text-primary-500" />} label="相席" time={`${openTime}-21:00`} price={locationPrices.TRAINING_SHARED.WEEKDAY.ALLDAY} unit="/人" />
                  )}
                </div>
              </div>
            )}
          </div>
        </section>
      </main>

      {/* 固定フッター */}
      <div className="footer-bar animate-slide-up">
        <Button fullWidth disabled={!facilityType} onClick={handleNext}>
          {facilityType ? '次へ' : '施設をえらぶ'}
          {facilityType && <FiArrowRight className="w-5 h-5" />}
        </Button>
      </div>
    </div>
  );
};
