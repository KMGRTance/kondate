// 材料の1行（「玉ねぎ 1/2個」「A しょうゆ 大さじ1と1/2」など）を構造化する。
// ルールベースのみ（AI API は使わない）。数値化できない分量は元の表記を必ず残す。

import { normalizeText } from './text';
import { canonicalUnit } from './units';

export interface Amount {
  quantity: number | null;     // 数値（範囲なら下限）
  quantityMax: number | null;  // 範囲の上限
  unit: string;                // 正規化済み単位
  vague: boolean;              // 適量・少々など数値化できない
  note: string;                // 併記（「約200g」など）
}

export interface ParsedIngredient {
  group_label: string;
  name: string;
  amount_text: string;
  quantity: number | null;
  quantity_max: number | null;
  unit: string;
  note: string;
  raw_text: string;
}

export type ParsedLine =
  | { kind: 'group'; label: string }
  | ({ kind: 'item' } & ParsedIngredient);

const VAGUE_WORDS = [
  '適量', '少々', '少量', 'ひとつまみ', '1つまみ', 'お好みで', 'お好み', '好みで', '適宜',
  '各適量', '各少々', 'たっぷり', '少し', 'ひとふり', '適当',
];

// 分数（1/2）を先に試す。逆順だと「1/2」の「1」だけにマッチしてしまう。
const NUM_SRC = String.raw`(?:\d+\/\d+|\d+(?:\.\d+)?(?:(?:と|\s)\d+\/\d+)?)`;
const NUM_AT_START = new RegExp(`^(${NUM_SRC})`);
const RANGE_SEP = /^\s*(?:〜|-|から)\s*/;

/** 「1と1/2」「1 1/2」「1/2」「1.5」を数値に。 */
export function parseNumber(token: string): number | null {
  const t = token.trim();
  let m = t.match(/^(\d+(?:\.\d+)?)(?:と|\s)(\d+)\/(\d+)$/);
  if (m) {
    const den = Number(m[3]);
    return den ? Number(m[1]) + Number(m[2]) / den : null;
  }
  m = t.match(/^(\d+)\/(\d+)$/);
  if (m) {
    const den = Number(m[2]);
    return den ? Number(m[1]) / den : null;
  }
  m = t.match(/^\d+(?:\.\d+)?$/);
  return m ? Number(t) : null;
}

/** 末尾の括弧書き（例: 「1個(約200g)」の「約200g」）を分離する。 */
function splitTrailingParen(s: string): [string, string] {
  const m = s.match(/^(.*?)\s*[(\[【]([^()\[\]【】]*)[)\]】]\s*$/);
  if (m && m[1].trim()) return [m[1].trim(), m[2].trim()];
  return [s, ''];
}

/** 数値（と範囲）を先頭から読む。 */
function readNumberRange(s: string): { q: number; qMax: number | null; rest: string } | null {
  const m = s.match(NUM_AT_START);
  if (!m) return null;
  const q = parseNumber(m[1]);
  if (q == null) return null;
  let rest = s.slice(m[0].length);
  let qMax: number | null = null;
  const sep = rest.match(RANGE_SEP);
  if (sep) {
    const after = rest.slice(sep[0].length);
    const m2 = after.match(NUM_AT_START);
    if (m2) {
      const v = parseNumber(m2[1]);
      if (v != null) {
        qMax = v;
        rest = after.slice(m2[0].length);
      }
    }
  }
  return { q, qMax, rest };
}

/**
 * 分量の文字列を解析する。解析できなければ null（呼び出し側で「数値化できない分量」として扱う）。
 * 例: 「大さじ1と1/2」「2〜3個」「1個(約200g)」「200g」「適量」「1本半」「1/2個分」
 */
export function parseAmount(input: string): Amount | null {
  let s = normalizeText(input);
  if (!s) return null;
  let note = '';
  [s, note] = splitTrailingParen(s);
  s = s.replace(/^(約|およそ|各)\s*/, '').replace(/(くらい|ぐらい|程度|位)$/, '').trim();
  // 「どんぶり2杯」「茶碗1杯」の器の名前は分量側の修飾として読み飛ばす
  s = s.replace(/^(どんぶり|丼|茶碗|茶わん|お茶碗|お茶わん)\s*(?=\d)/, '');

  if (VAGUE_WORDS.includes(s)) {
    return { quantity: null, quantityMax: null, unit: '', vague: true, note };
  }

  // 前置単位: 大さじ1、小さじ1/2、カップ1、大1
  const prefix = s.match(/^(大さじ|小さじ|大匙|小匙|カップ|cup|大|小)\s*(?=\d)/i);
  if (prefix) {
    const nr = readNumberRange(s.slice(prefix[0].length));
    if (!nr) return null;
    let { q, qMax } = nr;
    let rest = nr.rest.trim();
    if (rest.startsWith('半')) { q += 0.5; if (qMax != null) qMax += 0.5; rest = rest.slice(1).trim(); }
    if (rest === '杯' || rest === '弱' || rest === '強') rest = '';
    if (rest) return null;
    return { quantity: q, quantityMax: qMax, unit: canonicalUnit(prefix[1]), vague: false, note };
  }

  // 「半分」「半量」
  if (/^(半分|半量|1\/2量)$/.test(s)) {
    return { quantity: 0.5, quantityMax: null, unit: '', vague: false, note: s };
  }

  // 数値 + 後置単位: 2個、200g、2〜3本、1本半、1/2個分
  const nr = readNumberRange(s);
  if (!nr) return null;
  let { q, qMax } = nr;
  let unit = nr.rest.trim();
  // 「1本半」
  const half = unit.match(/^(.{1,4}?)半$/);
  if (half) { unit = half[1]; q += 0.5; if (qMax != null) qMax += 0.5; }
  unit = unit.replace(/分$/, '').replace(/(弱|強)$/, '').trim();
  if (unit.length > 6 || /\d/.test(unit)) return null;
  return { quantity: q, quantityMax: qMax, unit: canonicalUnit(unit), vague: false, note };
}

const BULLET = /^[・●○◯■□◆◇★☆※*•◎\-]+\s*/;
const GROUP_HEADING = /^(?:[\[【<〈《(]\s*)?([A-Za-z]|合わせ調味料|調味料|たれ|タレ|ソース|下味|衣)(?:\s*[\]】>〉》)])?\s*[:：]?$/;
const INLINE_GROUP_BRACKET = /^[\[【<〈《(]\s*([A-Za-z])\s*[\]】>〉》)]\s*(.+)$/;
const INLINE_GROUP_PLAIN = /^([A-Za-z])(?:\s+|[:：.・])(.+)$/;
const SEPARATORS = /(?:\s*(?:…+|‥+|\.{2,}|・{2,}|:|：|\t)\s*|\s+)/g;

function splitNameNotes(name: string): { name: string; notes: string[] } {
  const notes: string[] = [];
  let n = name;
  // 末尾・途中の括弧書きを備考へ
  n = n.replace(/[(\[【]([^()\[\]【】]*)[)\]】]/g, (_m, inner: string) => {
    if (inner.trim()) notes.push(inner.trim());
    return ' ';
  });
  n = n.replace(/\s+/g, ' ').trim();
  return { name: n, notes };
}

/** 材料の1行を解析する。グループ見出し（「【A】」など）なら kind: 'group'。 */
export function parseIngredientLine(line: string, currentGroup = ''): ParsedLine | null {
  const raw = (line ?? '').trim();
  let t = normalizeText(raw).replace(BULLET, '');
  if (!t) return null;

  const heading = t.match(GROUP_HEADING);
  if (heading && (t.length <= 8)) {
    const label = /^[A-Za-z]$/.test(heading[1]) ? heading[1].toUpperCase() : heading[1];
    return { kind: 'group', label };
  }

  let group = currentGroup;
  const ig = t.match(INLINE_GROUP_BRACKET) ?? t.match(INLINE_GROUP_PLAIN);
  if (ig) {
    group = ig[1].toUpperCase();
    t = ig[2].trim();
  }

  let name = t;
  let amountText = '';
  let amount: Amount | null = null;

  // 1) 区切り（空白・…・：など）の最後で分割して、右側が分量として読めるか
  const seps = [...t.matchAll(SEPARATORS)];
  for (let i = seps.length - 1; i >= 0 && !amount; i--) {
    const m = seps[i];
    const left = t.slice(0, m.index).trim();
    const right = t.slice((m.index ?? 0) + m[0].length).trim();
    if (!left || !right) continue;
    const a = parseAmount(right);
    if (a) { name = left; amountText = right; amount = a; }
  }
  // 2) 区切りが無い場合（「玉ねぎ1個」「砂糖大さじ1」）は、分量が始まる位置を探す
  if (!amount) {
    for (let i = 1; i < t.length; i++) {
      if (!/[\d大小カ適少ひお約各半]/.test(t[i])) continue;
      const a = parseAmount(t.slice(i));
      if (a) { name = t.slice(0, i).trim(); amountText = t.slice(i).trim(); amount = a; break; }
    }
  }

  const { name: cleanName, notes } = splitNameNotes(name.replace(/[…‥:：]+$/, ''));
  if (amount?.note) notes.push(amount.note);

  return {
    kind: 'item',
    group_label: group,
    name: cleanName || name,
    amount_text: amountText,
    quantity: amount && !amount.vague ? amount.quantity : null,
    quantity_max: amount && !amount.vague ? amount.quantityMax : null,
    unit: amount && !amount.vague ? amount.unit : '',
    note: notes.join(' '),
    raw_text: raw,
  };
}

/** 複数行のテキスト（材料リストの貼り付け）を解析する。見出し行でグループを引き継ぐ。 */
export function parseIngredientText(text: string): ParsedIngredient[] {
  const out: ParsedIngredient[] = [];
  let group = '';
  for (const line of (text ?? '').split(/\r?\n/)) {
    const p = parseIngredientLine(line, group);
    if (!p) continue;
    if (p.kind === 'group') { group = p.label; continue; }
    const { kind: _k, ...item } = p;
    out.push(item);
  }
  return out;
}

/** 編集画面から来た「分量」欄だけを解析して保存用の数値に変換する。 */
export function amountFields(amountText: string): { quantity: number | null; quantity_max: number | null; unit: string } {
  const a = amountText.trim() ? parseAmount(amountText) : null;
  if (!a || a.vague) return { quantity: null, quantity_max: null, unit: '' };
  return { quantity: a.quantity, quantity_max: a.quantityMax, unit: a.unit };
}
