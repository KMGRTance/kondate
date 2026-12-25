-- 献立アプリ 初期スキーマ
-- 方針: Muse（AIアシスタント）が D1 を直接読み書きしても迷わないよう、
--       列名は英語の素直な名前にし、意味をコメントで残す。
-- 日付は Asia/Tokyo 基準の 'YYYY-MM-DD' 文字列、日時は ISO8601（UTC, 'Z' 付き）文字列。

-- 材料マスタ（名寄せの基準）
CREATE TABLE ingredients (
  id           INTEGER PRIMARY KEY,
  name         TEXT NOT NULL UNIQUE,          -- 正規化済みの代表名（例: 醤油）
  category     TEXT NOT NULL DEFAULT 'その他', -- 野菜 / 肉・魚 / 卵・乳製品 / 乾物・缶詰 / 調味料 / 主食 / その他
  is_seasoning INTEGER NOT NULL DEFAULT 0,    -- 1: 調味料（買い物リストでは名前だけ表示）
  is_staple    INTEGER NOT NULL DEFAULT 0,    -- 1: 主食フラグ（米など。買い物リストでは名前だけ表示）
  is_excluded  INTEGER NOT NULL DEFAULT 0,    -- 1: 買い物リストに出さない（水など）
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 材料の別名（表記ゆれ → 代表名）
CREATE TABLE ingredient_aliases (
  alias         TEXT PRIMARY KEY,             -- 例: しょうゆ
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE
);
CREATE INDEX idx_ingredient_aliases_ingredient ON ingredient_aliases(ingredient_id);

-- レシピ
CREATE TABLE recipes (
  id             INTEGER PRIMARY KEY,
  title          TEXT NOT NULL,
  source_url     TEXT,                        -- 出典URL（取り込み元。必ず保持）
  image_url      TEXT,                        -- 出典サイトの画像URL（自前ホスティングはしない）
  servings       INTEGER NOT NULL DEFAULT 2,  -- 基準の人数
  cook_minutes   INTEGER,                     -- 調理時間（分）
  memo           TEXT NOT NULL DEFAULT '',
  is_favorite    INTEGER NOT NULL DEFAULT 0,
  origin         TEXT NOT NULL DEFAULT 'manual', -- 登録経路: manual / url / text / json / screenshot
  needs_review   INTEGER NOT NULL DEFAULT 0,  -- 1: 要確認（スクショ読み取り由来など）
  last_cooked_on TEXT,                        -- 最終調理日（meal_entries から再計算してキャッシュ）
  cook_count     INTEGER NOT NULL DEFAULT 0,  -- 調理回数（同上）
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_by     TEXT                         -- 最後に操作した人（Access のメール）
);
CREATE INDEX idx_recipes_source_url ON recipes(source_url);
CREATE INDEX idx_recipes_last_cooked ON recipes(last_cooked_on);

-- レシピの材料（構造化）
CREATE TABLE recipe_ingredients (
  id            INTEGER PRIMARY KEY,
  recipe_id     INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  position      INTEGER NOT NULL,             -- 表示順（0始まり）
  group_label   TEXT NOT NULL DEFAULT '',     -- 合わせ調味料のグループ（'A', 'B' など。無ければ空）
  ingredient_id INTEGER REFERENCES ingredients(id) ON DELETE SET NULL, -- 材料マスタ（名寄せ先）
  display_name  TEXT NOT NULL,                -- 画面に出す材料名（例: 玉ねぎ）
  amount_text   TEXT NOT NULL DEFAULT '',     -- 分量の表記（例: 大さじ1と1/2、2〜3個、適量）
  quantity      REAL,                         -- 分量の数値（範囲なら下限）。数値化できなければ NULL
  quantity_max  REAL,                         -- 範囲の上限（2〜3個 → 3）。範囲でなければ NULL
  unit          TEXT NOT NULL DEFAULT '',     -- 単位（g, ml, 個, 大さじ など）
  note          TEXT NOT NULL DEFAULT '',     -- 備考（みじん切り、約200g など）
  raw_text      TEXT NOT NULL DEFAULT ''      -- 取り込み時の元の1行（数値化できなくても必ず残す）
);
CREATE INDEX idx_recipe_ingredients_recipe ON recipe_ingredients(recipe_id, position);
CREATE INDEX idx_recipe_ingredients_ingredient ON recipe_ingredients(ingredient_id);

-- レシピの手順
CREATE TABLE recipe_steps (
  id        INTEGER PRIMARY KEY,
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  position  INTEGER NOT NULL,
  text      TEXT NOT NULL
);
CREATE INDEX idx_recipe_steps_recipe ON recipe_steps(recipe_id, position);

-- タグ
CREATE TABLE tags (
  id   INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);
CREATE TABLE recipe_tags (
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  tag_id    INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (recipe_id, tag_id)
);
CREATE INDEX idx_recipe_tags_tag ON recipe_tags(tag_id);

-- 献立エントリ（カレンダーの1品 or 自由テキスト）
CREATE TABLE meal_entries (
  id         INTEGER PRIMARY KEY,
  date       TEXT NOT NULL,                   -- 'YYYY-MM-DD'（Asia/Tokyo）
  slot       TEXT NOT NULL CHECK (slot IN ('breakfast', 'lunch', 'dinner')), -- 朝 / 昼 / 夜
  position   INTEGER NOT NULL DEFAULT 0,      -- 同じ枠内の並び順
  recipe_id  INTEGER REFERENCES recipes(id) ON DELETE SET NULL,
  free_text  TEXT,                            -- レシピ無しの枠（外食・残り物など）。レシピ削除時はタイトルを退避
  servings   INTEGER NOT NULL DEFAULT 2,      -- 予定人数（買い物リストの分量換算に使う）
  status     TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'cooked', 'skipped')), -- 予定 / 作った / スキップ
  rating     INTEGER CHECK (rating IS NULL OR rating BETWEEN 1 AND 5), -- ★1〜5
  memo       TEXT NOT NULL DEFAULT '',
  cooked_at  TEXT,                            -- 「作った」にした日時
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_by TEXT
);
CREATE INDEX idx_meal_entries_date ON meal_entries(date, slot, position);
CREATE INDEX idx_meal_entries_recipe ON meal_entries(recipe_id, status);

-- 買い物リスト（生成時点の内容を保存し、履歴として残す）
CREATE TABLE shopping_lists (
  id           INTEGER PRIMARY KEY,
  start_date   TEXT NOT NULL,
  end_date     TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  created_by   TEXT,
  regenerated_at TEXT                         -- 最後に再生成した日時
);
CREATE INDEX idx_shopping_lists_range ON shopping_lists(start_date, end_date);

CREATE TABLE shopping_items (
  id            INTEGER PRIMARY KEY,
  list_id       INTEGER NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
  item_key      TEXT NOT NULL,                -- 再生成時の突き合わせキー（'ing:12' / 'name:xxx' / 手動は 'manual:<uuid>'）
  ingredient_id INTEGER REFERENCES ingredients(id) ON DELETE SET NULL,
  name          TEXT NOT NULL,
  category      TEXT NOT NULL DEFAULT 'その他',
  amount_text   TEXT NOT NULL DEFAULT '',     -- 合算済みの分量表記（調味料・主食は空）
  is_manual     INTEGER NOT NULL DEFAULT 0,   -- 1: 手動追加（再生成しても消えない）
  at_home       INTEGER NOT NULL DEFAULT 0,   -- 1: 家にある（買わない）
  checked       INTEGER NOT NULL DEFAULT 0,   -- 1: 買った
  checked_by    TEXT,
  sources_json  TEXT NOT NULL DEFAULT '[]',   -- 由来: [{"date":"2026-12-25","slot":"dinner","title":"肉じゃが","amount":"2個"}]
  position      INTEGER NOT NULL DEFAULT 0,
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX idx_shopping_items_list ON shopping_items(list_id, category, position);
CREATE UNIQUE INDEX idx_shopping_items_key ON shopping_items(list_id, item_key);
