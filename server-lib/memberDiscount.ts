// 会員区分の割引の決まり（サーバー側の計算は必ずここを通す。画面側の同じ計算は src/lib/price.ts）
//   体育館 = gymDiscount* ／ トレーニングルーム = trainingDiscount*
//   相席プランだけ別の割引にするときは sharedDiscount*（例: 社員は相席だけ無料。空なら trainingDiscount* と同じ）
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type MemberTypeLike = Record<string, any>;

export function effectiveDiscount(m: MemberTypeLike, facilityType: string): { type: string; value: number } {
  const isGym = facilityType === 'GYM';
  if (!isGym && m.monthlyCoversTraining) return { type: 'FREE', value: 0 };
  if (facilityType === 'TRAINING_SHARED' && m.sharedDiscountType) {
    return { type: m.sharedDiscountType, value: Number(m.sharedDiscountValue) || 0 };
  }
  const type = isGym ? m.gymDiscountType : m.trainingDiscountType;
  if (type) return { type, value: Number(isGym ? m.gymDiscountValue : m.trainingDiscountValue) || 0 };
  // 施設別の設定が無い会員区分は、共通の割引設定を使う
  return { type: m.discountType || 'NONE', value: Number(m.discountValue) || 0 };
}

/** 通常料金 base（duration 時間ぶん）から引く額 */
export function memberDiscountOf(m: MemberTypeLike, facilityType: string, base: number, duration: number): number {
  const { type, value } = effectiveDiscount(m, facilityType);
  if (type === 'FREE') return base;
  if (type === 'PERCENTAGE') return Math.floor(base * (value / 100));
  if (type === 'FIXED_PER_HOUR') return Math.min(base, Math.abs(value) * duration);
  return 0;
}

/** LaBOLA の顧客タイプ → 会員区分のコード（社員は「その他」「TR-00」の 2 通りで登録されていたものを 1 つにまとめた） */
export function memberCodeOfLabola(customerType: string): string {
  const v = (customerType || '').trim();
  if (v === 'S-01') return 'S-01';
  if (v === 'TR-00' || v === 'T-00' || v === 'その他' || v === '社員') return 'STAFF';
  if (v === 'TR-01' || v === 'T-01') return 'TR-01';
  // LaBOLA の顧客タイプ名は「マンスリーサブスク会員」（旧称: 学生会員）
  if (v === '学生会員' || v === 'マンスリーサブスク会員') return 'STUDENT';
  return 'GENERAL';
}
