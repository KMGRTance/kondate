// 全データの JSON エクスポートと、そこからの復元（インポート）。
// 復元は「全削除 → テーブルごとに分割して投入」。1リクエストの CPU・パラメータ上限に
// 収まるよう、画面側が 200 行ずつに分けて送る。

import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { all, bad, first, idParam, notFound, readJson, run } from '../lib/db';
import { daysBetween, nowIso, todayIn } from '../lib/date';
import { INITIAL_FOLDERS, parseColor } from '../lib/folders';
import { parseImage } from '../lib/image';
import { normalizeText } from '../lib/text';

export const backup = new Hono<AppEnv>();

export const BACKUP_VERSION = 1;

/** 画像の本体（base64）を持つテーブル */
const IMAGE_TABLES = ['recipe_images', 'recipe_step_images'];

/** 投入順（親 → 子）。列はホワイトリスト。 */
export const TABLES: Record<string, string[]> = {
  ingredients: ['id', 'name', 'category', 'is_seasoning', 'is_staple', 'is_excluded', 'created_at'],
  ingredient_aliases: ['alias', 'ingredient_id'],
  recipes: ['id', 'title', 'source_url', 'image_url', 'servings', 'cook_minutes', 'memo', 'is_favorite', 'origin',
    'needs_review', 'last_cooked_on', 'cook_count', 'created_at', 'updated_at', 'updated_by'],
  recipe_images: ['recipe_id', 'version', 'created_at', 'data'],
  recipe_ingredients: ['id', 'recipe_id', 'position', 'group_label', 'ingredient_id', 'display_name', 'amount_text',
    'quantity', 'quantity_max', 'unit', 'note', 'raw_text'],
  recipe_steps: ['id', 'recipe_id', 'position', 'text'],
  recipe_step_images: ['step_id', 'version', 'created_at', 'data'],
  tags: ['id', 'name', 'kind', 'color', 'sort_order'],
  recipe_tags: ['recipe_id', 'tag_id'],
  meal_entries: ['id', 'date', 'slot', 'position', 'recipe_id', 'free_text', 'servings', 'status', 'rating', 'memo',
    'cooked_at', 'created_at', 'updated_at', 'updated_by'],
  shopping_lists: ['id', 'start_date', 'end_date', 'created_at', 'created_by', 'regenerated_at'],
  shopping_items: ['id', 'list_id', 'item_key', 'ingredient_id', 'name', 'category', 'amount_text', 'is_manual',
    'at_home', 'checked', 'checked_by', 'sources_json', 'position', 'updated_at'],
};

// 画像はまとめて読むとメモリと CPU の上限を超えるため、本体は含めずに id の一覧（image_recipe_ids / image_step_ids）だけを返す。
// 画面側が /images/:id と /step-images/:id から1枚ずつ取り、tables に入れて1つのファイルにする。
backup.get('/export', async (c) => {
  const tables: Record<string, unknown[]> = {};
  const names = Object.keys(TABLES).filter((t) => !IMAGE_TABLES.includes(t));
  const results = await c.env.DB.batch(names.map((t) => c.env.DB.prepare(`SELECT ${TABLES[t].join(', ')} FROM ${t}`)));
  names.forEach((t, i) => { tables[t] = results[i].results ?? []; });
  const images = await all<{ recipe_id: number }>(c.env.DB, 'SELECT recipe_id FROM recipe_images ORDER BY recipe_id');
  const stepImages = await all<{ step_id: number }>(c.env.DB, 'SELECT step_id FROM recipe_step_images ORDER BY step_id');
  const stamp = nowIso().slice(0, 10);
  c.header('Content-Disposition', `attachment; filename="kondate-backup-${stamp}.json"`);
  return c.json({
    app: 'kondate', version: BACKUP_VERSION, exported_at: nowIso(), exported_by: c.get('user'), tables,
    image_recipe_ids: images.map((r) => r.recipe_id), image_step_ids: stepImages.map((r) => r.step_id),
  });
});

backup.get('/images/:id', async (c) => {
  const row = await first(c.env.DB, `SELECT ${TABLES.recipe_images.join(', ')} FROM recipe_images WHERE recipe_id = ?1`, idParam(c.req.param('id')));
  if (!row) notFound('画像が見つかりませんでした。');
  return c.json(row);
});

backup.get('/step-images/:id', async (c) => {
  const row = await first(c.env.DB, `SELECT ${TABLES.recipe_step_images.join(', ')} FROM recipe_step_images WHERE step_id = ?1`, idParam(c.req.param('id')));
  if (!row) notFound('画像が見つかりませんでした。');
  return c.json(row);
});

// 最終バックアップ日時の記録。画面が画像まで集めてファイルを作り終えたあとに呼ぶ
// （/export の時点で記録すると、画像の取得に失敗しても「実施済み」になってしまうため）
backup.post('/complete', async (c) => {
  const at = nowIso();
  await run(c.env.DB, `INSERT INTO app_settings (key, value) VALUES ('last_backup_at', ?1)
    ON CONFLICT (key) DO UPDATE SET value = excluded.value`, at);
  return c.json({ last_backup_at: at });
});

// 復元 1/3: 全データを削除（子 → 親の順）
backup.post('/restore/begin', async (c) => {
  const body = await readJson<{ confirm?: string }>(c.req);
  if (body.confirm !== 'DELETE_ALL') bad('確認文字列が正しくありません。');
  const order = Object.keys(TABLES).reverse();
  await c.env.DB.batch(order.map((t) => c.env.DB.prepare(`DELETE FROM ${t}`)));
  return c.json({ ok: true });
});

// 復元 2/3: テーブルごとに行を投入
backup.post('/restore/rows', async (c) => {
  const body = await readJson<{ table?: string; rows?: unknown[] }>(c.req);
  const table = body.table ?? '';
  const cols = TABLES[table];
  if (!cols) bad(`不明なテーブルです: ${table}`);
  if (!Array.isArray(body.rows)) bad('rows が配列ではありません。');
  if (body.rows.length > 500) bad('1回に送れるのは500行までです。');
  if (body.rows.length === 0) return c.json({ inserted: 0 });
  const rows = body.rows.map((r) => {
    if (!r || typeof r !== 'object') bad('行の形式が正しくありません。');
    const o: Record<string, unknown> = {};
    for (const col of cols) o[col] = (r as Record<string, unknown>)[col] ?? null;
    return o;
  });
  const select = cols.map((col) => `json_extract(value, '$.${col}')`).join(', ');
  const sql = `INSERT INTO ${table} (${cols.join(', ')}) SELECT ${select} FROM json_each(?1)`;
  const filtered = rows.map((r) => {
    // created_at などの NOT NULL DEFAULT 列が欠けていたら現在時刻で埋める
    for (const col of ['created_at', 'updated_at']) if (col in r && r[col] == null) r[col] = nowIso();
    if (IMAGE_TABLES.includes(table)) parseImage(r.data);
    if (table === 'tags') { // 旧形式（種別・色・並び順が無い）はいったん通常タグとして入れる
      r.kind = r.kind === 'folder' ? 'folder' : 'tag';
      r.color = parseColor(r.color);
    }
    return r;
  });
  const res = await c.env.DB.prepare(sql).bind(JSON.stringify(filtered)).run();
  return c.json({ inserted: res.meta.changes ?? rows.length });
});

// 復元 3/3: フォルダが1つも無い（旧形式のバックアップだった）ときは、初期フォルダを登録し直す。
// 同名のタグはその行をフォルダにするので、レシピとの結びつきは保たれる。
backup.post('/restore/finish', async (c) => {
  const tags = (await c.env.DB.prepare('SELECT id, name, kind FROM tags').all<{ id: number; name: string; kind: string }>()).results;
  if (tags.some((t) => t.kind === 'folder')) return c.json({ folders_added: 0 });
  await c.env.DB.batch(INITIAL_FOLDERS.map(([name, color], i) => {
    const same = tags.find((t) => t.name === name) ?? tags.find((t) => normalizeText(t.name) === normalizeText(name));
    return same
      ? c.env.DB.prepare(`UPDATE tags SET name = ?2, kind = 'folder', color = ?3, sort_order = ?4 WHERE id = ?1`).bind(same.id, name, color, i + 1)
      : c.env.DB.prepare(`INSERT INTO tags (name, kind, color, sort_order) VALUES (?1, 'folder', ?2, ?3)`).bind(name, color, i + 1);
  }));
  return c.json({ folders_added: INITIAL_FOLDERS.length });
});

// 件数の確認（復元後のチェックと、設定画面の「データの状態」用）
backup.get('/stats', async (c) => {
  // D1 は複合 SELECT（UNION ALL）の項数上限が小さいため、テーブルごとの文を batch で送る
  const names = Object.keys(TABLES);
  const db = c.env.DB;
  // image_bytes は D1 に保存している大きさ（base64）。octet_length は画像の本体を読まずに長さだけを返す
  const health = db.prepare(
    `SELECT (SELECT COUNT(*) FROM tags WHERE kind = 'folder') AS folders,
            (SELECT COUNT(*) FROM recipes WHERE id NOT IN (
               SELECT rt.recipe_id FROM recipe_tags rt JOIN tags t ON t.id = rt.tag_id WHERE t.kind = 'folder')) AS untagged,
            (SELECT COUNT(*) FROM recipes WHERE needs_review = 1) AS needs_review,
            (SELECT COALESCE(SUM(octet_length(data)), 0) FROM recipe_images)
              + (SELECT COALESCE(SUM(octet_length(data)), 0) FROM recipe_step_images) AS image_bytes,
            (SELECT value FROM app_settings WHERE key = 'last_backup_at') AS last_backup_at`);
  const res = await db.batch([...names.map((t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`)), health]);
  const h = res[names.length].results[0] as { last_backup_at: string | null };
  const tz = c.env.APP_TZ || 'Asia/Tokyo';
  return c.json({
    counts: Object.fromEntries(names.map((t, i) => [t, (res[i].results?.[0] as { n: number }).n])),
    health: {
      ...h,
      // 最後のバックアップから何日たったか（東京の日付で数える）。未実施なら null
      days_since_backup: h.last_backup_at ? daysBetween(todayIn(tz, new Date(h.last_backup_at)), todayIn(tz)) : null,
    },
  });
});
