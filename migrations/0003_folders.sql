-- レシピの「フォルダ」。専用テーブルは作らず、tags に種別を持たせる。
ALTER TABLE tags ADD COLUMN kind TEXT NOT NULL DEFAULT 'tag' CHECK (kind IN ('folder', 'tag')); -- folder: フォルダ画面に出す / tag: 通常タグ
ALTER TABLE tags ADD COLUMN color TEXT;         -- フォルダアイコンの色 '#rrggbb'（通常タグは NULL）
ALTER TABLE tags ADD COLUMN sort_order INTEGER; -- フォルダの並び順（通常タグは NULL）

-- レシピ保存時の正規化で括弧が半角になった同名タグがあれば、フォルダ名の表記にそろえて引き継ぐ
UPDATE tags SET name = '豚ロース（厚切り）'
WHERE name = '豚ロース(厚切り)' AND NOT EXISTS (SELECT 1 FROM tags WHERE name = '豚ロース（厚切り）');

-- 初期フォルダ。同名のタグがあればその行をフォルダにする（id は変わらないので recipe_tags は保たれる）。
-- 同じ内容が src/lib/folders.ts の INITIAL_FOLDERS にもある（旧形式バックアップの復元で使う）。
INSERT INTO tags (name, kind, color, sort_order) VALUES
  ('牛肉', 'folder', '#e58a8a', 1),
  ('牛豚ひき肉', 'folder', '#e58a8a', 2),
  ('鶏もも肉', 'folder', '#e58a8a', 3),
  ('豚バラ', 'folder', '#e58a8a', 4),
  ('鶏むね肉', 'folder', '#e58a8a', 5),
  ('豚ロース', 'folder', '#e58a8a', 6),
  ('豚ひき肉', 'folder', '#e58a8a', 7),
  ('豚ロース（厚切り）', 'folder', '#e58a8a', 8),
  ('豚バラブロック', 'folder', '#e58a8a', 9),
  ('うどん', 'folder', '#e3bd63', 10),
  ('パスタ', 'folder', '#e3bd63', 11),
  ('ご飯もの', 'folder', '#e3bd63', 12),
  ('鮭', 'folder', '#7fb8dd', 13),
  ('タラ', 'folder', '#7fb8dd', 14),
  ('副菜', 'folder', '#8fc98f', 15),
  ('デザート', 'folder', '#e8a0bf', 16),
  ('汁物', 'folder', '#8fc98f', 17),
  ('おにぎり', 'folder', '#a8a8a8', 18),
  ('その他', 'folder', '#eda06f', 19),
  ('魚', 'folder', '#7fb8dd', 20)
ON CONFLICT (name) DO UPDATE SET kind = excluded.kind, color = excluded.color, sort_order = excluded.sort_order;
