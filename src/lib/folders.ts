// フォルダ = tags の kind='folder' の行。色・並び順を持つ。

import { normalizeText } from './text';

export const DEFAULT_FOLDER_COLOR = '#a8a8a8';

/** 初期フォルダ（並び順どおり）。migrations/0003_folders.sql と同じ内容にすること */
export const INITIAL_FOLDERS: ReadonlyArray<readonly [name: string, color: string]> = [
  ['牛肉', '#e58a8a'], ['牛豚ひき肉', '#e58a8a'], ['鶏もも肉', '#e58a8a'], ['豚バラ', '#e58a8a'], ['鶏むね肉', '#e58a8a'],
  ['豚ロース', '#e58a8a'], ['豚ひき肉', '#e58a8a'], ['豚ロース（厚切り）', '#e58a8a'], ['豚バラブロック', '#e58a8a'],
  ['うどん', '#e3bd63'], ['パスタ', '#e3bd63'], ['ご飯もの', '#e3bd63'], ['鮭', '#7fb8dd'], ['タラ', '#7fb8dd'],
  ['副菜', '#8fc98f'], ['デザート', '#e8a0bf'], ['汁物', '#8fc98f'], ['おにぎり', '#a8a8a8'], ['その他', '#eda06f'], ['魚', '#7fb8dd'],
];

/** '#rrggbb' だけを通す（小文字にそろえる）。それ以外は null */
export function parseColor(v: unknown): string | null {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null;
}

/**
 * レシピに付ける名前を、登録済みフォルダの表記にそろえる。
 * 保存時の正規化で「豚ロース（厚切り）」の括弧などが半角になっても、同じフォルダに結びつけるため。
 */
export function matchFolderNames(names: string[], folderNames: string[]): string[] {
  const byKey = new Map(folderNames.map((n) => [normalizeText(n), n]));
  return [...new Set(names.map((n) => byKey.get(normalizeText(n)) ?? n))];
}

/** タグの並び: フォルダを並び順どおりに先に、通常タグを後に（t は tags の別名） */
export const TAG_ORDER = `CASE t.kind WHEN 'folder' THEN 0 ELSE 1 END, t.sort_order, t.name`;
