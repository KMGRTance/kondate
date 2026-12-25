import { describe, expect, it } from 'vitest';
import { parseAmount, parseIngredientLine, parseIngredientText } from '../src/lib/quantity';

describe('parseAmount', () => {
  it.each([
    ['1個', 1, null, '個'],
    ['1/2個', 0.5, null, '個'],
    ['½個', 0.5, null, '個'],
    ['大さじ1と1/2', 1.5, null, '大さじ'],
    ['大さじ1・1/2'.replace('・', 'と'), 1.5, null, '大さじ'],
    ['小さじ1/2', 0.5, null, '小さじ'],
    ['大1', 1, null, '大さじ'],
    ['２〜３個', 2, 3, '個'],
    ['2~3本', 2, 3, '本'],
    ['200g', 200, null, 'g'],
    ['２００ｇ', 200, null, 'g'],
    ['1.5kg', 1.5, null, 'kg'],
    ['400cc', 400, null, 'ml'],
    ['カップ1', 1, null, 'カップ'],
    ['1本半', 1.5, null, '本'],
    ['1/2個分', 0.5, null, '個'],
    ['約200g', 200, null, 'g'],
    ['2', 2, null, ''],
  ])('%s', (input, q, qMax, unit) => {
    const a = parseAmount(input);
    expect(a).not.toBeNull();
    expect(a!.quantity).toBeCloseTo(q);
    expect(a!.quantityMax).toBe(qMax);
    expect(a!.unit).toBe(unit);
    expect(a!.vague).toBe(false);
  });

  it('併記を備考に分ける', () => {
    const a = parseAmount('1個(約200g)')!;
    expect(a.quantity).toBe(1);
    expect(a.unit).toBe('個');
    expect(a.note).toBe('約200g');
  });

  it.each(['適量', '少々', 'お好みで', 'ひとつまみ'])('数値化できない: %s', (s) => {
    const a = parseAmount(s)!;
    expect(a.vague).toBe(true);
    expect(a.quantity).toBeNull();
  });

  it('分量として読めない文字列は null', () => {
    expect(parseAmount('みじん切り')).toBeNull();
    expect(parseAmount('')).toBeNull();
  });
});

describe('parseIngredientLine', () => {
  const item = (line: string, group = '') => {
    const p = parseIngredientLine(line, group);
    if (!p || p.kind !== 'item') throw new Error(`not item: ${line}`);
    return p;
  };

  it('空白区切り', () => {
    const p = item('玉ねぎ 1/2個');
    expect(p.name).toBe('玉ねぎ');
    expect(p.quantity).toBe(0.5);
    expect(p.unit).toBe('個');
    expect(p.amount_text).toBe('1/2個');
    expect(p.raw_text).toBe('玉ねぎ 1/2個');
  });

  it('区切り無し', () => {
    const p = item('砂糖大さじ1');
    expect(p.name).toBe('砂糖');
    expect(p.unit).toBe('大さじ');
    expect(item('鶏もも肉1枚').name).toBe('鶏もも肉');
  });

  it('名前の括弧は備考', () => {
    const p = item('鶏もも肉（300g） 1枚');
    expect(p.name).toBe('鶏もも肉');
    expect(p.note).toBe('300g');
    expect(p.quantity).toBe(1);
    expect(item('玉ねぎ(みじん切り) 1/4個').note).toBe('みじん切り');
  });

  it('分量側の併記', () => {
    const p = item('にんじん 1本（約150g）');
    expect(p.name).toBe('にんじん');
    expect(p.quantity).toBe(1);
    expect(p.note).toBe('約150g');
  });

  it('合わせ調味料グループ', () => {
    expect(item('A しょうゆ 大さじ2').group_label).toBe('A');
    expect(item('(A)しょうゆ 大さじ2').group_label).toBe('A');
    expect(item('【B】みりん 大さじ1').group_label).toBe('B');
    expect(item('★酒 大さじ1', 'A').group_label).toBe('A');
    expect(parseIngredientLine('【A】')).toEqual({ kind: 'group', label: 'A' });
    expect(parseIngredientLine('<合わせ調味料>')).toEqual({ kind: 'group', label: '合わせ調味料' });
  });

  it('リーダー・コロン区切り', () => {
    expect(item('しょうゆ……大さじ1').name).toBe('しょうゆ');
    expect(item('塩：少々').amount_text).toBe('少々');
  });

  it('器の名前は分量側（デリッシュキッチンの表記）', () => {
    const p = item('ごはん どんぶり2杯(400g)');
    expect(p.name).toBe('ごはん');
    expect(p.amount_text).toBe('どんぶり2杯(400g)');
    expect(p.quantity).toBe(2);
    expect(p.unit).toBe('杯');
    expect(p.note).toBe('400g');
  });

  it('数値化できない分量は表記を残す', () => {
    const p = item('塩 少々');
    expect(p.quantity).toBeNull();
    expect(p.amount_text).toBe('少々');
  });

  it('範囲は下限・上限を保持', () => {
    const p = item('卵 2〜3個');
    expect(p.quantity).toBe(2);
    expect(p.quantity_max).toBe(3);
  });

  it('分量無し', () => {
    const p = item('サラダ油');
    expect(p.name).toBe('サラダ油');
    expect(p.amount_text).toBe('');
  });

  it('「大根」「小松菜」を分量と誤認しない', () => {
    expect(item('大根 10cm').name).toBe('大根');
    expect(item('小松菜 1束').name).toBe('小松菜');
  });
});

describe('parseIngredientText', () => {
  it('見出しでグループを引き継ぐ', () => {
    const items = parseIngredientText('豚バラ肉 200g\n【A】\nしょうゆ 大さじ2\nみりん 大さじ2\n\n・ごま油 小さじ1');
    expect(items.map((i) => [i.name, i.group_label])).toEqual([
      ['豚バラ肉', ''],
      ['しょうゆ', 'A'],
      ['みりん', 'A'],
      ['ごま油', 'A'],
    ]);
  });
});
