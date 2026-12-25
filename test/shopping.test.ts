import { describe, expect, it } from 'vitest';
import { aggregateShopping, shoppingListText, type PlanIngredientRow } from '../src/lib/shopping';
import { addDays, todayIn, weekStartSunday } from '../src/lib/date';

function row(p: Partial<PlanIngredientRow>): PlanIngredientRow {
  return {
    meal_id: 1, date: '2026-12-25', slot: 'dinner', servings: 2, recipe_id: 1, title: 'テスト',
    recipe_servings: 2, display_name: '玉ねぎ', amount_text: '1個', quantity: 1, unit: '個',
    ingredient_id: 3, ing_name: '玉ねぎ', category: '野菜', is_seasoning: 0, is_staple: 0, is_excluded: 0,
    ...p,
  };
}

describe('aggregateShopping', () => {
  it('同じ材料を合算する', () => {
    const items = aggregateShopping([row({}), row({ quantity: 2, amount_text: '2個', meal_id: 2 })]);
    expect(items).toHaveLength(1);
    expect(items[0].amount_text).toBe('3個');
    expect(items[0].sources).toHaveLength(2);
  });

  it('g と kg を換算して合算', () => {
    const items = aggregateShopping([
      row({ ingredient_id: 9, ing_name: '豚こま切れ肉', category: '肉・魚', quantity: 800, unit: 'g' }),
      row({ ingredient_id: 9, ing_name: '豚こま切れ肉', category: '肉・魚', quantity: 0.3, unit: 'kg' }),
    ]);
    expect(items[0].amount_text).toBe('1.1kg');
  });

  it('換算できない単位は併記', () => {
    const items = aggregateShopping([
      row({ ingredient_id: 5, ing_name: '卵', category: '卵・乳製品', quantity: 2, unit: '個' }),
      row({ ingredient_id: 5, ing_name: '卵', category: '卵・乳製品', quantity: 1, unit: 'パック' }),
    ]);
    expect(items[0].amount_text).toBe('2個 + 1パック');
  });

  it('人数換算を反映（基準2人→予定4人）', () => {
    const items = aggregateShopping([row({ servings: 4, quantity: 1.5 })]);
    expect(items[0].amount_text).toBe('3個');
  });

  it('調味料と米は名前だけ、水は出さない', () => {
    const items = aggregateShopping([
      row({ ingredient_id: 20, ing_name: '醤油', display_name: 'しょうゆ', category: '調味料', is_seasoning: 1, quantity: 2, unit: '大さじ' }),
      row({ ingredient_id: 30, ing_name: '米', display_name: 'ご飯', category: '主食', is_staple: 1, quantity: 300, unit: 'g' }),
      row({ ingredient_id: 1, ing_name: '水', display_name: '水', category: 'その他', is_excluded: 1, quantity: 200, unit: 'ml' }),
    ]);
    expect(items.map((i) => [i.name, i.amount_text])).toEqual([['醤油', ''], ['米', '']]);
  });

  it('数値化できない分量は表記のまま（調味料以外）', () => {
    const items = aggregateShopping([
      row({ ingredient_id: 40, ing_name: '小ねぎ', quantity: null, unit: '', amount_text: '適量' }),
    ]);
    expect(items[0].amount_text).toBe('適量');
  });

  it('マスタ未登録の材料も名前で名寄せし、カテゴリを推定', () => {
    const items = aggregateShopping([
      row({ ingredient_id: null, ing_name: null, category: null, display_name: 'セロリ', quantity: 1, unit: '本' }),
      row({ ingredient_id: null, ing_name: null, category: null, display_name: 'セロリ', quantity: 1, unit: '本' }),
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].category).toBe('野菜');
    expect(items[0].amount_text).toBe('2本');
  });

  it('カテゴリ順に並ぶ', () => {
    const items = aggregateShopping([
      row({ ingredient_id: 50, ing_name: '牛乳', category: '卵・乳製品', quantity: 200, unit: 'ml' }),
      row({ ingredient_id: 51, ing_name: '豚バラ肉', category: '肉・魚', quantity: 200, unit: 'g' }),
      row({}),
    ]);
    expect(items.map((i) => i.category)).toEqual(['野菜', '肉・魚', '卵・乳製品']);
    expect(items[2].amount_text).toBe('200ml');
  });

  it('テキスト出力はチェック済み・家にあるを除く', () => {
    const text = shoppingListText({ start_date: '2026-12-25', end_date: '2026-12-31' }, [
      { name: '玉ねぎ', category: '野菜', amount_text: '3個', checked: 0, at_home: 0 },
      { name: 'にんじん', category: '野菜', amount_text: '1本', checked: 1, at_home: 0 },
      { name: '醤油', category: '調味料', amount_text: '', checked: 0, at_home: 1 },
    ]);
    expect(text).toContain('□ 玉ねぎ 3個');
    expect(text).not.toContain('にんじん');
    expect(text).not.toContain('醤油');
  });
});

describe('date', () => {
  it('UTC の夜でも東京の日付になる', () => {
    // 2026-12-24T16:00Z = 東京 12/25 01:00
    expect(todayIn('Asia/Tokyo', new Date('2026-12-24T16:00:00Z'))).toBe('2026-12-25');
  });
  it('週は日曜始まり', () => {
    expect(weekStartSunday('2026-12-25')).toBe('2026-12-20'); // 12/25 は金曜
    expect(weekStartSunday('2026-12-20')).toBe('2026-12-20');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});
