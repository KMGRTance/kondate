# Muse 向け: D1（kondate）を直接読み書きするときのガイド

Homehub と同じく、Muse は D1 `kondate` に直接 SQL を発行して構いません。
ただし、画面（API）が自動でやっている「後始末」を SQL 側でも同じように行ってください。

- 日付は **Asia/Tokyo の 'YYYY-MM-DD'**。SQL で今日を出すなら `date('now', '+9 hours')`
- 週は **日曜始まり**: `date(date('now','+9 hours'), '-6 days', 'weekday 0')` がその週の日曜
- 日時は ISO8601 UTC（`strftime('%Y-%m-%dT%H:%M:%SZ','now')`）
- `updated_by` / `created_by` には `'muse'` を入れる

## テーブルの関係

```
recipes ─┬─ recipe_ingredients ── ingredients ── ingredient_aliases
         ├─ recipe_steps ── recipe_step_images（手順の画像。1手順1枚）
         ├─ recipe_images（アップロード画像。1レシピ1枚）
         └─ recipe_tags ── tags
meal_entries ── recipes（recipe_id。自由テキスト枠は recipe_id NULL + free_text）
shopping_lists ── shopping_items
app_settings（key / value。最終バックアップ日時 `last_backup_at` だけ。アプリが書き込むので変更しない）
```

列の意味は `migrations/` の SQL のコメントを参照。

### フォルダと通常タグ

どちらも `tags` の行で、`kind` で区別する。フォルダ専用のテーブルは無い。

| 列 | フォルダ（`kind='folder'`） | 通常タグ（`kind='tag'`、既定値） |
|---|---|---|
| `name` | 牛肉、副菜、汁物 など（全体で重複不可） | 主菜、時短、作り置き など |
| `color` | アイコンの色。小文字の `#rrggbb` | NULL |
| `sort_order` | 並び順（1〜） | NULL |

- レシピをフォルダに入れる = `recipe_tags` に行を足す。複数のフォルダに入れてよい
- 既存の行の `kind` は変えない。フォルダの色は家族が画面で変えていることがあるので、頼まれたとき以外は上書きしない
- 名前は表記どおりに書く（「豚ロース（厚切り）」の括弧は全角）

### レシピの画像

- `recipes.image_url` は出典サイトの画像URL。`recipe_images` に行があれば、画面ではそちらを優先して表示する
- `recipe_images.data` は base64 の JPEG で大きい（最大約400KB）。`SELECT *` で読まず、必要な列だけを指定する
- 画像の登録・差し替えは API（`uploaded_image`）で行う。レシピを削除すると画像も自動で消える
- 手順の画像は `recipe_step_images`（列は同じ形）。`recipe_steps.id` に結びついているので、**手順を SQL で直すときは `UPDATE` で行い、削除して入れ直さない**（手順の行を消すと画像も消える）

## よく使う操作

### 今週の献立を見る

```sql
SELECT m.date, m.slot, COALESCE(r.title, m.free_text) AS title, m.servings, m.status
FROM meal_entries m LEFT JOIN recipes r ON r.id = m.recipe_id
WHERE m.date BETWEEN date(date('now','+9 hours'), '-6 days', 'weekday 0')
                 AND date(date('now','+9 hours'), '-6 days', 'weekday 0', '+6 days')
ORDER BY m.date, CASE m.slot WHEN 'breakfast' THEN 0 WHEN 'lunch' THEN 1 ELSE 2 END, m.position;
```

### 献立を登録する（レシピ名で指定）

```sql
INSERT INTO meal_entries (date, slot, position, recipe_id, servings, status, updated_by)
VALUES ('2026-12-28', 'dinner',
        (SELECT COALESCE(MAX(position) + 1, 0) FROM meal_entries WHERE date = '2026-12-28' AND slot = 'dinner'),
        (SELECT id FROM recipes WHERE title = '肉じゃが'), 2, 'planned', 'muse');
```

自由テキスト（外食など）は `recipe_id` を NULL にし、`free_text` に入れる。

### 「作った」にする（調理回数・最終調理日を必ず更新する）

```sql
UPDATE meal_entries SET status = 'cooked', cooked_at = strftime('%Y-%m-%dT%H:%M:%SZ','now'), updated_by = 'muse' WHERE id = :meal_id;
-- 後始末: レシピの集計を再計算（status / date / recipe_id を変えたとき・削除したときは毎回）
UPDATE recipes SET
  cook_count     = (SELECT COUNT(*)  FROM meal_entries WHERE recipe_id = :recipe_id AND status = 'cooked'),
  last_cooked_on = (SELECT MAX(date) FROM meal_entries WHERE recipe_id = :recipe_id AND status = 'cooked')
WHERE id = :recipe_id;
```

### フォルダを使う

```sql
-- フォルダの一覧と件数（0件も含む）
SELECT t.id, t.name, t.color, COUNT(rt.recipe_id) AS count
FROM tags t LEFT JOIN recipe_tags rt ON rt.tag_id = t.id
WHERE t.kind = 'folder' GROUP BY t.id ORDER BY t.sort_order;

-- レシピをフォルダに入れる
INSERT OR IGNORE INTO recipe_tags (recipe_id, tag_id)
SELECT :recipe_id, id FROM tags WHERE name = '牛肉' AND kind = 'folder';

-- 未分類のレシピ（フォルダが1つも付いていない）
SELECT id, title FROM recipes WHERE id NOT IN (
  SELECT rt.recipe_id FROM recipe_tags rt JOIN tags t ON t.id = rt.tag_id WHERE t.kind = 'folder');

-- 新しいフォルダを末尾に作る（同じ名前のタグが無いことを先に確かめる）
INSERT INTO tags (name, kind, color, sort_order)
SELECT '鍋もの', 'folder', '#a8a8a8', COALESCE(MAX(sort_order), 0) + 1 FROM tags WHERE kind = 'folder';
```

### 買い物リストの未チェック項目を見る

```sql
SELECT s.category, s.name, s.amount_text
FROM shopping_items s
WHERE s.list_id = (SELECT id FROM shopping_lists ORDER BY created_at DESC, id DESC LIMIT 1)
  AND s.checked = 0 AND s.at_home = 0
ORDER BY s.position;
```

### 買い物リストを作る・再生成する

集計ロジック（名寄せ・単位換算・人数換算）は Worker 側にあるので、**SQL で組み立てずに API を使う**こと。
API は Access で守られているため、Access のサービストークンが必要（必要になったら設定する）。

- 作成: `POST /api/shopping-lists {"start_date":"…","end_date":"…"}`
- 再生成: `POST /api/shopping-lists/:id/regenerate {"confirm":true}`

## レシピを SQL で登録するとき

画面・API（`POST /api/recipes`）を使うと、次の処理を自動で行う。SQL で直接登録する場合は、これを再現する。

1. 材料名を材料マスタに結びつける: `ingredients.name` か `ingredient_aliases.alias` が一致するものの id を `recipe_ingredients.ingredient_id` に入れる。どちらにも無ければ `ingredients` に新しく追加する（カテゴリ・調味料フラグ・主食フラグを適切に付ける）。
2. 分量 `amount_text`（例: 「大さじ1と1/2」）から `quantity` / `quantity_max` / `unit` を数値化する。
   - 単位は `g kg ml L 大さじ 小さじ カップ` に正規化（cc → ml）。
   - 範囲「2〜3個」は quantity=2, quantity_max=3。
   - 数値にできない分量（適量など）は quantity を NULL にする。
   - `raw_text` には元の1行を必ず残す。
3. `source_url` は、`#` 以降と `utm_*` パラメータを除いて保存する（重複判定に使う）。
4. スクショ読み取りなど、誤りがあり得るものは `origin='screenshot'`, `needs_review=1` にする。

迷ったら `POST /api/recipes` に JSON を送るのが確実（分量の解析と材料の結びつけを API 側がやる）。
