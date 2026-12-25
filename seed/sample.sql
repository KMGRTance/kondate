-- 動作確認用サンプル: レシピ3件 + 今週（日曜始まり）1週間分の献立
-- 日付は実行時点の東京の日付から計算する。何度流しても重複しないよう、同名レシピがあれば追加しない。
-- 使い方: npm run db:seed:local   （本番に入れる場合は npm run db:seed:remote）

-- ---------- レシピ ----------
INSERT INTO recipes (title, source_url, image_url, servings, cook_minutes, memo, is_favorite, origin, updated_by)
SELECT '【サンプル】肉じゃが', NULL, NULL, 2, 30, '煮汁が少なくなるまで煮ると味がしみる。', 1, 'manual', 'seed'
WHERE NOT EXISTS (SELECT 1 FROM recipes WHERE title = '【サンプル】肉じゃが');

INSERT INTO recipes (title, source_url, image_url, servings, cook_minutes, memo, is_favorite, origin, updated_by)
SELECT '【サンプル】豚の生姜焼き', NULL, NULL, 2, 15, '', 0, 'manual', 'seed'
WHERE NOT EXISTS (SELECT 1 FROM recipes WHERE title = '【サンプル】豚の生姜焼き');

INSERT INTO recipes (title, source_url, image_url, servings, cook_minutes, memo, is_favorite, origin, updated_by)
SELECT '【サンプル】豆腐とわかめの味噌汁', NULL, NULL, 2, 10, '', 0, 'manual', 'seed'
WHERE NOT EXISTS (SELECT 1 FROM recipes WHERE title = '【サンプル】豆腐とわかめの味噌汁');

-- ---------- 材料（材料名 → 辞書の代表名/別名で ingredient_id を解決） ----------
INSERT INTO recipe_ingredients (recipe_id, position, group_label, ingredient_id, display_name, amount_text, quantity, quantity_max, unit, note, raw_text)
SELECT r.id, v.position, v.grp,
       COALESCE((SELECT id FROM ingredients WHERE name = v.name), (SELECT ingredient_id FROM ingredient_aliases WHERE alias = v.name)),
       v.name, v.amount, v.q, v.qmax, v.unit, v.note, v.name || ' ' || v.amount
FROM (SELECT column1 AS title, column2 AS position, column3 AS grp, column4 AS name, column5 AS amount, column6 AS q, column7 AS qmax, column8 AS unit, column9 AS note FROM (VALUES
  ('【サンプル】肉じゃが', 0, '', '牛こま切れ肉', '150g', 150, NULL, 'g', ''),
  ('【サンプル】肉じゃが', 1, '', 'じゃがいも', '3個', 3, NULL, '個', ''),
  ('【サンプル】肉じゃが', 2, '', '玉ねぎ', '1個', 1, NULL, '個', 'くし切り'),
  ('【サンプル】肉じゃが', 3, '', 'にんじん', '1/2本', 0.5, NULL, '本', ''),
  ('【サンプル】肉じゃが', 4, '', 'サラダ油', '大さじ1', 1, NULL, '大さじ', ''),
  ('【サンプル】肉じゃが', 5, '', '水', '200ml', 200, NULL, 'ml', ''),
  ('【サンプル】肉じゃが', 6, 'A', 'しょうゆ', '大さじ2', 2, NULL, '大さじ', ''),
  ('【サンプル】肉じゃが', 7, 'A', '砂糖', '大さじ1と1/2', 1.5, NULL, '大さじ', ''),
  ('【サンプル】肉じゃが', 8, 'A', 'みりん', '大さじ1', 1, NULL, '大さじ', ''),
  ('【サンプル】豚の生姜焼き', 0, '', '豚ロース薄切り肉', '200g', 200, NULL, 'g', ''),
  ('【サンプル】豚の生姜焼き', 1, '', '玉ねぎ', '1/2個', 0.5, NULL, '個', '薄切り'),
  ('【サンプル】豚の生姜焼き', 2, '', 'キャベツ', '2〜3枚', 2, 3, '枚', 'せん切り'),
  ('【サンプル】豚の生姜焼き', 3, 'A', 'しょうが', '1かけ', 1, NULL, 'かけ', 'すりおろし'),
  ('【サンプル】豚の生姜焼き', 4, 'A', '醤油', '大さじ2', 2, NULL, '大さじ', ''),
  ('【サンプル】豚の生姜焼き', 5, 'A', '酒', '大さじ1', 1, NULL, '大さじ', ''),
  ('【サンプル】豚の生姜焼き', 6, '', 'ごはん', '2膳', 2, NULL, '膳', ''),
  ('【サンプル】豆腐とわかめの味噌汁', 0, '', '豆腐', '1/2丁', 0.5, NULL, '丁', ''),
  ('【サンプル】豆腐とわかめの味噌汁', 1, '', '乾燥わかめ', '大さじ1', 1, NULL, '大さじ', ''),
  ('【サンプル】豆腐とわかめの味噌汁', 2, '', '長ねぎ', '適量', NULL, NULL, '', ''),
  ('【サンプル】豆腐とわかめの味噌汁', 3, '', '水', '400ml', 400, NULL, 'ml', ''),
  ('【サンプル】豆腐とわかめの味噌汁', 4, '', '和風だしの素', '小さじ1', 1, NULL, '小さじ', ''),
  ('【サンプル】豆腐とわかめの味噌汁', 5, '', 'みそ', '大さじ2', 2, NULL, '大さじ', '')
)) AS v
JOIN recipes r ON r.title = v.title
WHERE NOT EXISTS (SELECT 1 FROM recipe_ingredients x WHERE x.recipe_id = r.id);

-- 辞書に無い材料（豚ロース薄切り肉など）は別名で解決される。解決できなければ NULL のまま（集計時は名前で名寄せ）。

INSERT INTO recipe_steps (recipe_id, position, text)
SELECT r.id, v.position, v.text FROM (SELECT column1 AS title, column2 AS position, column3 AS text FROM (VALUES
  ('【サンプル】肉じゃが', 0, 'じゃがいもは一口大、玉ねぎはくし切り、にんじんは乱切りにする。'),
  ('【サンプル】肉じゃが', 1, '鍋に油を熱して牛肉を炒め、色が変わったら野菜を加えて炒める。'),
  ('【サンプル】肉じゃが', 2, '水とAを加え、落としぶたをして中火で15分煮る。'),
  ('【サンプル】豚の生姜焼き', 0, 'Aを混ぜておく。'),
  ('【サンプル】豚の生姜焼き', 1, 'フライパンで豚肉と玉ねぎを焼き、Aを絡める。'),
  ('【サンプル】豚の生姜焼き', 2, 'キャベツと一緒に盛り付ける。'),
  ('【サンプル】豆腐とわかめの味噌汁', 0, '鍋に水とだしの素を入れて温め、さいの目に切った豆腐とわかめを入れる。'),
  ('【サンプル】豆腐とわかめの味噌汁', 1, '火を止めてみそを溶き入れ、ねぎを散らす。')
)) AS v
JOIN recipes r ON r.title = v.title
WHERE NOT EXISTS (SELECT 1 FROM recipe_steps x WHERE x.recipe_id = r.id);

INSERT OR IGNORE INTO tags (name) VALUES ('主菜'), ('汁物'), ('時短'), ('作り置き');
INSERT OR IGNORE INTO recipe_tags (recipe_id, tag_id)
SELECT r.id, t.id FROM (SELECT column1 AS title, column2 AS tag FROM (VALUES
  ('【サンプル】肉じゃが', '主菜'),
  ('【サンプル】肉じゃが', '作り置き'),
  ('【サンプル】豚の生姜焼き', '主菜'),
  ('【サンプル】豚の生姜焼き', '時短'),
  ('【サンプル】豆腐とわかめの味噌汁', '汁物'),
  ('【サンプル】豆腐とわかめの味噌汁', '時短')
)) AS v JOIN recipes r ON r.title = v.title JOIN tags t ON t.name = v.tag;

-- ---------- 今週の献立（日曜始まり。東京の日付で計算） ----------
-- 週の日曜日 = date(今日(東京), '-6 days', 'weekday 0')
INSERT INTO meal_entries (date, slot, position, recipe_id, free_text, servings, status, updated_by)
SELECT date(date('now', '+9 hours'), '-6 days', 'weekday 0', '+' || v.d || ' days'), v.slot, v.pos,
       (SELECT id FROM recipes WHERE title = v.title), v.free, v.servings, 'planned', 'seed'
FROM (SELECT column1 AS d, column2 AS slot, column3 AS pos, column4 AS title, column5 AS free, column6 AS servings FROM (VALUES
  (0, 'dinner', 0, '【サンプル】肉じゃが', NULL, 2),
  (0, 'dinner', 1, '【サンプル】豆腐とわかめの味噌汁', NULL, 2),
  (1, 'dinner', 0, '【サンプル】豚の生姜焼き', NULL, 2),
  (2, 'dinner', 0, NULL, '残り物', 2),
  (3, 'dinner', 0, '【サンプル】肉じゃが', NULL, 4),
  (3, 'dinner', 1, '【サンプル】豆腐とわかめの味噌汁', NULL, 2),
  (4, 'dinner', 0, NULL, '外食', 2),
  (5, 'breakfast', 0, '【サンプル】豆腐とわかめの味噌汁', NULL, 2),
  (5, 'dinner', 0, '【サンプル】豚の生姜焼き', NULL, 2),
  (6, 'lunch', 0, NULL, 'お弁当', 2),
  (6, 'dinner', 0, '【サンプル】肉じゃが', NULL, 2)
)) AS v
WHERE NOT EXISTS (SELECT 1 FROM meal_entries WHERE updated_by = 'seed');
