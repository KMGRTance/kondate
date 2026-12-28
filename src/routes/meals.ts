import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { all, bad, first, idParam, notFound, optInt, optStr, readJson } from '../lib/db';
import { daysBetween, isDateString, nowIso } from '../lib/date';

export const meals = new Hono<AppEnv>();

const SLOTS = ['breakfast', 'lunch', 'dinner'];
const STATUSES = ['planned', 'cooked', 'skipped'];

export const MEAL_SELECT = `SELECT m.id, m.date, m.slot, m.position, m.recipe_id, m.free_text, m.servings, m.status,
    m.rating, m.memo, m.cooked_at, m.updated_by, r.title AS recipe_title, r.image_url AS recipe_image,
    r.servings AS recipe_servings, r.cook_minutes AS recipe_cook_minutes
  FROM meal_entries m LEFT JOIN recipes r ON r.id = m.recipe_id`;

const SLOT_ORDER = `CASE m.slot WHEN 'breakfast' THEN 0 WHEN 'lunch' THEN 1 ELSE 2 END`;

export function listMeals(db: D1Database, from: string, to: string) {
  return all(db, `${MEAL_SELECT} WHERE m.date BETWEEN ?1 AND ?2 ORDER BY m.date, ${SLOT_ORDER}, m.position, m.id`, from, to);
}

/** レシピの最終調理日・調理回数を meal_entries から再計算する文 */
export function recomputeStats(db: D1Database, recipeId: number): D1PreparedStatement {
  return db.prepare(
    `UPDATE recipes SET
       cook_count = (SELECT COUNT(*) FROM meal_entries WHERE recipe_id = ?1 AND status = 'cooked'),
       last_cooked_on = (SELECT MAX(date) FROM meal_entries WHERE recipe_id = ?1 AND status = 'cooked')
     WHERE id = ?1`).bind(recipeId);
}

meals.get('/', async (c) => {
  const from = c.req.query('from');
  const to = c.req.query('to');
  if (!isDateString(from) || !isDateString(to)) bad('期間（from / to）を YYYY-MM-DD で指定してください。');
  const span = daysBetween(from, to);
  if (span < 0 || span > 62) bad('期間は62日以内で指定してください。');
  return c.json({ items: await listMeals(c.env.DB, from, to) });
});

// rating・position・cooked_at は、削除の取り消し（DELETE が返した deleted をそのまま送る）で元の内容に戻すために受け取る
meals.post('/', async (c) => {
  const body = await readJson<{
    date?: string; slot?: string; recipe_id?: number | null; free_text?: string | null; servings?: number; status?: string; memo?: string;
    rating?: number | null; position?: number | null; cooked_at?: string | null;
  }>(c.req);
  if (!isDateString(body.date)) bad('日付が正しくありません。');
  if (!SLOTS.includes(body.slot ?? '')) bad('朝・昼・夜のどれかを指定してください。');
  const recipeId = body.recipe_id == null ? null : Number(body.recipe_id);
  // 削除したレシピのタイトル（200文字まで）が free_text に残っていることがある
  const freeText = optStr(body.free_text, 200, '自由テキスト');
  if (recipeId == null && !freeText) bad('レシピを選ぶか、自由テキストを入力してください。');
  if (recipeId != null) {
    const r = await first(c.env.DB, 'SELECT id FROM recipes WHERE id = ?1', recipeId);
    if (!r) notFound('選んだレシピが見つかりませんでした。');
  }
  const servings = optInt(body.servings, 1, 50, '人数') ?? 2;
  const status = STATUSES.includes(body.status ?? '') ? body.status! : 'planned';
  const cookedAt = optStr(body.cooked_at, 30, '作った日時');
  if (cookedAt && !/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(cookedAt)) bad('作った日時が正しくありません。');
  const stmts = [c.env.DB.prepare(
    `INSERT INTO meal_entries (date, slot, position, recipe_id, free_text, servings, status, memo, cooked_at, updated_by, rating)
     VALUES (?1, ?2, COALESCE(?10, (SELECT MAX(position) + 1 FROM meal_entries WHERE date = ?1 AND slot = ?2), 0),
             ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?11) RETURNING id`)
    .bind(body.date, body.slot, recipeId, freeText || null, servings, status, optStr(body.memo, 2000, 'メモ'),
      status === 'cooked' ? cookedAt || nowIso() : null, c.get('user'),
      optInt(body.position, 0, 100000, '並び順'), optInt(body.rating, 1, 5, '評価'))];
  if (recipeId != null && status === 'cooked') stmts.push(recomputeStats(c.env.DB, recipeId));
  const [inserted] = await c.env.DB.batch<{ id: number }>(stmts);
  return c.json({ id: inserted.results[0].id }, 201);
});

meals.patch('/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  const body = await readJson<Record<string, unknown>>(c.req);
  const current = await first<{ recipe_id: number | null; status: string }>(c.env.DB, 'SELECT recipe_id, status FROM meal_entries WHERE id = ?1', id);
  if (!current) notFound('献立が見つかりませんでした。削除された可能性があります。');

  const sets: string[] = [];
  const binds: unknown[] = [id];
  const set = (col: string, v: unknown) => { binds.push(v); sets.push(`${col} = ?${binds.length}`); };

  if ('status' in body) {
    if (!STATUSES.includes(String(body.status))) bad('状態が正しくありません。');
    set('status', body.status);
    if (body.status === 'cooked' && current.status !== 'cooked') set('cooked_at', nowIso());
    if (body.status !== 'cooked') set('cooked_at', null);
  }
  if ('rating' in body) set('rating', optInt(body.rating, 1, 5, '評価'));
  if ('memo' in body) set('memo', optStr(body.memo, 2000, 'メモ'));
  if ('servings' in body) set('servings', optInt(body.servings, 1, 50, '人数') ?? 2);
  if ('free_text' in body) set('free_text', optStr(body.free_text, 100, '自由テキスト') || null);
  if ('date' in body) { if (!isDateString(body.date)) bad('日付が正しくありません。'); set('date', body.date); }
  if ('slot' in body) { if (!SLOTS.includes(String(body.slot))) bad('朝・昼・夜のどれかを指定してください。'); set('slot', body.slot); }
  if (sets.length === 0) bad('変更する項目がありません。');
  set('updated_at', nowIso());
  set('updated_by', c.get('user'));

  const stmts = [c.env.DB.prepare(`UPDATE meal_entries SET ${sets.join(', ')} WHERE id = ?1`).bind(...binds)];
  if (current.recipe_id != null && ('status' in body || 'date' in body)) stmts.push(recomputeStats(c.env.DB, current.recipe_id));
  await c.env.DB.batch(stmts);
  const [row] = await all(c.env.DB, `${MEAL_SELECT} WHERE m.id = ?1`, id);
  return c.json(row);
});

meals.delete('/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  const current = await first<{ recipe_id: number | null }>(c.env.DB, 'SELECT recipe_id FROM meal_entries WHERE id = ?1', id);
  if (!current) return c.json({ ok: true });
  const stmts = [c.env.DB.prepare(
    `DELETE FROM meal_entries WHERE id = ?1
     RETURNING date, slot, position, recipe_id, free_text, servings, status, rating, memo, cooked_at`).bind(id)];
  if (current.recipe_id != null) stmts.push(recomputeStats(c.env.DB, current.recipe_id));
  const [removed] = await c.env.DB.batch(stmts);
  return c.json({ ok: true, deleted: removed.results[0] }); // POST /meals にそのまま送ると元に戻せる
});
