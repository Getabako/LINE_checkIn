// 困ったときの連絡先（2026-12-25 石塚さん指定）。公式アカウントを切り替えたら LINE_URL を差し替える
// LINE の予約完了メッセージの連絡先は server-lib/notify.ts の CONTACT_LINES
export const CONTACT = {
  weekday: { label: '平日 9:00〜17:00', tel: '018-838-6943' },
  other: { label: '夜間・早朝・土日祝', tel: '050-1784-0792' },
  mail: 'mintai@lpower.jp',
  lineUrl: 'https://lin.ee/8CFEgoB',
} as const;
