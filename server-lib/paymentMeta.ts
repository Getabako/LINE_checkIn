// Stripe の支払いに付ける「どの施設の売上か」の情報。
// Stripe の支払い詳細・検索・レポート（payment_metadata[facility] など）で、施設ごとに分けて見るためのもの。
//   location     … 拠点のコード（ASP / YABASE）
//   facilityType … 施設のコード（GYM / TRAINING_PRIVATE / TRAINING_SHARED。イベント・月額会員で決まらないときは空）
//   facility     … 施設の名前（例: ASP 体育館）
//   saleType     … 売上の種類（施設予約 / イベント参加費 / 月額会員）
const LOCATIONS: Record<string, string> = { ASP: 'ASP', YABASE: 'やばせ' };
const FACILITIES: Record<string, string> = {
  GYM: '体育館',
  TRAINING_PRIVATE: 'トレーニングルーム（貸切）',
  TRAINING_SHARED: 'トレーニングルーム（相席）',
};

export type SaleType = '施設予約' | 'イベント参加費' | '月額会員';

export function facilityMeta(saleType: SaleType, location?: string | null, facilityType?: string | null) {
  const place = LOCATIONS[location || ''] || location || '';
  const room = saleType === '月額会員' ? 'トレーニングルーム' : FACILITIES[facilityType || ''] || facilityType || '';
  return {
    location: location || '',
    facilityType: facilityType || '',
    facility: [place, room].filter(Boolean).join(' '),
    saleType,
  };
}
