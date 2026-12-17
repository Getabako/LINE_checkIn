import type { FacilityType } from './api';

// 画面で使うイラスト（public/images/illust/、Codex で生成・同じ画風）
const BASE = '/images/illust';

export const ILLUST = {
  hero: `${BASE}/hero.webp`,
  event: `${BASE}/event.webp`,
  calendar: `${BASE}/calendar.webp`,
  done: `${BASE}/done.webp`,
  empty: `${BASE}/empty.webp`,
  pay: `${BASE}/pay.webp`,
  review: `${BASE}/review.webp`,
  stepPhone: `${BASE}/step-phone.webp`,
  stepDoor: `${BASE}/step-door.webp`,
  stepDoor2: `${BASE}/step-door2.webp`,
  stepEnter: `${BASE}/step-enter.webp`,
  stepExit: `${BASE}/step-exit.webp`,
} as const;

export const FACILITY_ILLUST: Record<FacilityType, string> = {
  GYM: `${BASE}/fac-gym.webp`,
  TRAINING_PRIVATE: `${BASE}/fac-private.webp`,
  TRAINING_SHARED: `${BASE}/fac-shared.webp`,
};

// 管理画面で入力された説明文から絵文字を除く（画面に絵文字を出さない）
export const stripEmoji = (text: string): string =>
  text.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '').replace(/[ \t]+\n/g, '\n').trim();
