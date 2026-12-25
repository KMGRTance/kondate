// 買い物リストの集計（純粋関数。DB アクセスはルート側で1クエリにまとめて行う）

import { CATEGORIES, guessCategory } from './categorize';
import { ingredientKey } from './text';
import { formatAmount, formatMass, formatNumber, formatVolume, toBase, unitKind, PREFIX_UNITS } from './units';

/** 集計の入力: 期間内の「予定」献立 × レシピ材料 の1行 */
export interface PlanIngredientRow {
  meal_id: number;
  date: string;
  slot: string;
  servings: number;          // 献立の予定人数
  recipe_id: number;
  title: string;
  recipe_servings: number;   // レシピの基準人数
  display_name: string;
  amount_text: string;
  quantity: number | null;   // 範囲なら下限（少ないほうで集計する方針）
  unit: string;
  ingredient_id: number | null;
  ing_name: string | null;
  category: string | null;
  is_seasoning: number | null;
  is_staple: number | null;
  is_excluded: number | null;
}

export interface ShoppingSource {
  date: string;
  slot: string;
  title: string;
  amount: string;
}

export interface AggregatedItem {
  item_key: string;
  ingredient_id: number | null;
  name: string;
  category: string;
  amount_text: string;
  sources: ShoppingSource[];
}

interface Acc {
  item_key: string;
  ingredient_id: number | null;
  name: string;
  category: string;
  nameOnly: boolean;
  mass: number; hasMass: boolean;
  volume: number; hasVolume: boolean; volumeUnits: Set<string>;
  counts: Map<string, number>;
  vague: string[];
  sources: ShoppingSource[];
}

export function categoryOrder(category: string): number {
  const i = (CATEGORIES as readonly string[]).indexOf(category);
  return i < 0 ? CATEGORIES.length : i;
}

/** 体積の合計表示。大さじ・小さじだけで構成されていれば大さじ換算、それ以外は ml / L。 */
function formatVolumeTotal(ml: number, units: Set<string>): string {
  const spoonsOnly = [...units].every((u) => u === '大さじ' || u === '小さじ');
  if (spoonsOnly && ml < 15) return `小さじ${formatNumber(ml / 5)}`;
  if (spoonsOnly && ml <= 150) return `大さじ${formatNumber(ml / 15)}`;
  return formatVolume(ml);
}

export function aggregateShopping(rows: PlanIngredientRow[]): AggregatedItem[] {
  const map = new Map<string, Acc>();

  for (const r of rows) {
    const guessed = r.ingredient_id == null ? guessCategory(r.display_name) : null;
    const excluded = r.ingredient_id != null ? !!r.is_excluded : !!guessed?.is_excluded;
    if (excluded) continue; // 水などは出さない

    const key = r.ingredient_id != null ? `ing:${r.ingredient_id}` : `name:${ingredientKey(r.display_name)}`;
    const name = r.ing_name ?? r.display_name;
    const category = r.category ?? guessed?.category ?? 'その他';
    const nameOnly = r.ingredient_id != null
      ? !!r.is_seasoning || !!r.is_staple
      : !!guessed?.is_seasoning || !!guessed?.is_staple;

    let acc = map.get(key);
    if (!acc) {
      acc = {
        item_key: key, ingredient_id: r.ingredient_id, name, category, nameOnly,
        mass: 0, hasMass: false, volume: 0, hasVolume: false, volumeUnits: new Set(),
        counts: new Map(), vague: [], sources: [],
      };
      map.set(key, acc);
    }

    const recipeServings = r.recipe_servings > 0 ? r.recipe_servings : 2;
    const factor = (r.servings > 0 ? r.servings : 2) / recipeServings;
    let lineAmount = r.amount_text;

    if (r.quantity != null && Number.isFinite(r.quantity)) {
      const q = r.quantity * factor;
      const kind = unitKind(r.unit);
      if (kind === 'mass') { acc.mass += toBase(q, r.unit); acc.hasMass = true; }
      else if (kind === 'volume') { acc.volume += toBase(q, r.unit); acc.hasVolume = true; acc.volumeUnits.add(r.unit); }
      else acc.counts.set(r.unit, (acc.counts.get(r.unit) ?? 0) + q);
      lineAmount = formatAmount(q, null, r.unit);
    } else if (r.amount_text.trim()) {
      const v = r.amount_text.trim();
      if (!acc.vague.includes(v)) acc.vague.push(v);
    }

    acc.sources.push({ date: r.date, slot: r.slot, title: r.title, amount: lineAmount });
  }

  const items: AggregatedItem[] = [];
  for (const acc of map.values()) {
    let amount = '';
    if (!acc.nameOnly) {
      const parts: string[] = [];
      if (acc.hasMass) parts.push(formatMass(acc.mass));
      if (acc.hasVolume) parts.push(formatVolumeTotal(acc.volume, acc.volumeUnits));
      for (const [unit, q] of acc.counts) {
        parts.push((PREFIX_UNITS as readonly string[]).includes(unit) ? `${unit}${formatNumber(q)}` : `${formatNumber(q)}${unit}`);
      }
      // 数値化できない分量（適量・少々など）は、その表記のまま併記
      parts.push(...acc.vague);
      amount = parts.join(' + ');
    }
    items.push({
      item_key: acc.item_key,
      ingredient_id: acc.ingredient_id,
      name: acc.name,
      category: acc.category,
      amount_text: amount,
      sources: acc.sources,
    });
  }

  items.sort((a, b) => categoryOrder(a.category) - categoryOrder(b.category) || a.name.localeCompare(b.name, 'ja'));
  return items;
}

const SLOT_LABEL: Record<string, string> = { breakfast: '朝', lunch: '昼', dinner: '夜' };

/** LINE 等に貼る用のテキスト。チェック済み・家にあるは除く。 */
export function shoppingListText(
  list: { start_date: string; end_date: string },
  items: Array<{ name: string; category: string; amount_text: string; checked: number; at_home: number }>,
): string {
  const lines: string[] = [`買い物リスト（${list.start_date.slice(5).replace('-', '/')}〜${list.end_date.slice(5).replace('-', '/')}）`];
  const groups = new Map<string, string[]>();
  for (const it of items) {
    if (it.checked || it.at_home) continue;
    const arr = groups.get(it.category) ?? [];
    arr.push(`□ ${it.name}${it.amount_text ? ` ${it.amount_text}` : ''}`);
    groups.set(it.category, arr);
  }
  const cats = [...groups.keys()].sort((a, b) => categoryOrder(a) - categoryOrder(b));
  for (const c of cats) {
    lines.push('', `【${c}】`, ...groups.get(c)!);
  }
  if (cats.length === 0) lines.push('', '（買うものはありません）');
  return lines.join('\n');
}

export { SLOT_LABEL };
