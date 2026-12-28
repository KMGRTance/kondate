-- アップロードした手順の画像（1手順1枚）。形式は recipe_images と同じ。
-- 位置ではなく手順の id に結びつけるので、並び替えても正しい手順に付いたままになる。
CREATE TABLE recipe_step_images (
  step_id    INTEGER PRIMARY KEY REFERENCES recipe_steps(id) ON DELETE CASCADE, -- 手順やレシピを消すと画像も消える
  version    TEXT NOT NULL,  -- 画像を差し替えるたびに変わる値（表示URLに付けて、端末に残った古い画像を使わせない）
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  data       TEXT NOT NULL   -- JPEG を base64 にした文字列（元のサイズで300KBまで）。大きいので最後の列に置く
);
