// 単位の正規化・換算・表示

export const PREFIX_UNITS = ['大さじ', '小さじ', 'カップ'] as const;

/** 質量（g 換算） */
const MASS: Record<string, number> = { g: 1, kg: 1000 };
/** 体積（ml 換算）。大さじ15ml・小さじ5ml・カップ200ml */
const VOLUME: Record<string, number> = { ml: 1, L: 1000, 大さじ: 15, 小さじ: 5, カップ: 200 };

const UNIT_ALIASES: Record<string, string> = {
  g: 'g', gr: 'g', グラム: 'g', グラム程度: 'g',
  kg: 'kg', キロ: 'kg', キログラム: 'kg',
  ml: 'ml', cc: 'ml', ミリリットル: 'ml', ミリ: 'ml',
  l: 'L', リットル: 'L',
  大さじ: '大さじ', 大匙: '大さじ', 大: '大さじ', tbsp: '大さじ',
  小さじ: '小さじ', 小匙: '小さじ', 小: '小さじ', tsp: '小さじ',
  カップ: 'カップ', cup: 'カップ', cups: 'カップ',
  こ: '個', ヶ: '個', ケ: '個', コ: '個',
};

export function canonicalUnit(unit: string): string {
  const u = (unit ?? '').trim();
  if (!u) return '';
  return UNIT_ALIASES[u.toLowerCase()] ?? UNIT_ALIASES[u] ?? u;
}

export function unitKind(unit: string): 'mass' | 'volume' | 'count' {
  if (unit in MASS) return 'mass';
  if (unit in VOLUME) return 'volume';
  return 'count';
}

export function toBase(quantity: number, unit: string): number {
  return quantity * (MASS[unit] ?? VOLUME[unit] ?? 1);
}

/** 数値を見やすく丸める（小数第2位まで、末尾の0は消す）。 */
export function formatNumber(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  return String(rounded);
}

/** 分量の表示（大さじ・小さじ・カップは単位を前に置く）。 */
export function formatAmount(quantity: number | null, quantityMax: number | null, unit: string): string {
  if (quantity == null) return '';
  const num = quantityMax != null && quantityMax !== quantity
    ? `${formatNumber(quantity)}〜${formatNumber(quantityMax)}`
    : formatNumber(quantity);
  return (PREFIX_UNITS as readonly string[]).includes(unit) ? `${unit}${num}` : `${num}${unit}`;
}

/** 質量の合計を g / kg で表示。 */
export function formatMass(grams: number): string {
  return grams >= 1000 ? `${formatNumber(grams / 1000)}kg` : `${Math.round(grams)}g`;
}

/** 体積の合計を ml / L で表示。 */
export function formatVolume(ml: number): string {
  return ml >= 1000 ? `${formatNumber(ml / 1000)}L` : `${Math.round(ml)}ml`;
}
