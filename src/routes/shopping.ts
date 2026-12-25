import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { all, bad, conflict, first, idParam, notFound, optStr, readJson, run } from '../lib/db';
import { aggregateShopping, shoppingListText, type AggregatedItem, type PlanIngredientRow } from '../lib/shopping';
import { addDays, daysBetween, isDateString, nowIso, todayIn } from '../lib/date';
import { isCategory } from '../lib/categorize';

export const shopping = new Hono<AppEnv>();

/** 期間内の「予定」献立に必要な材料を1クエリで取得して集計 */
async function computeItems(db: D1Database, start: string, end: string): Promise<AggregatedItem[]> {
  const rows = await all<PlanIngredientRow>(db,
    `SELECT m.id AS meal_id, m.date, m.slot, m.servings, r.id AS recipe_id, r.title, r.servings AS recipe_servings,
            ri.display_name, ri.amount_text, ri.quantity, ri.unit, ri.ingredient_id,
            i.name AS ing_name, i.category, i.is_seasoning, i.is_staple, i.is_excluded
     FROM meal_entries m
     JOIN recipes r ON r.id = m.recipe_id
     JOIN recipe_ingredients ri ON ri.recipe_id = r.id
     LEFT JOIN ingredients i ON i.id = ri.ingredient_id
     WHERE m.date BETWEEN ?1 AND ?2 AND m.status = 'planned'
     ORDER BY m.date, m.slot, m.position, ri.position`, start, end);
  return aggregateShopping(rows);
}

function insertItemsStmt(db: D1Database, listId: number, items: AggregatedItem[], startPos: number): D1PreparedStatement {
  const rows = items.map((it, i) => ({
    item_key: it.item_key, ingredient_id: it.ingredient_id, name: it.name, category: it.category,
    amount_text: it.amount_text, sources_json: JSON.stringify(it.sources), position: startPos + i,
  }));
  return db.prepare(
    `INSERT INTO shopping_items (list_id, item_key, ingredient_id, name, category, amount_text, sources_json, position)
     SELECT ?1, json_extract(value, '$.item_key'), json_extract(value, '$.ingredient_id'), json_extract(value, '$.name'),
            json_extract(value, '$.category'), json_extract(value, '$.amount_text'), json_extract(value, '$.sources_json'),
            json_extract(value, '$.position')
     FROM json_each(?2)`).bind(listId, JSON.stringify(rows));
}

async function loadList(db: D1Database, id: number) {
  const [listRes, itemRes] = await db.batch([
    db.prepare('SELECT * FROM shopping_lists WHERE id = ?1').bind(id),
    db.prepare(`SELECT id, item_key, ingredient_id, name, category, amount_text, is_manual, at_home, checked, checked_by, sources_json, position
                FROM shopping_items WHERE list_id = ?1 ORDER BY position, id`).bind(id),
  ]);
  const list = listRes.results?.[0] as { start_date: string; end_date: string } | undefined;
  if (!list) return null;
  return { ...list, items: itemRes.results ?? [] };
}

// 履歴
shopping.get('/', async (c) => {
  const rows = await all(c.env.DB,
    `SELECT l.id, l.start_date, l.end_date, l.created_at, l.created_by, l.regenerated_at,
            COUNT(s.id) AS item_count,
            SUM(CASE WHEN s.checked = 1 OR s.at_home = 1 THEN 1 ELSE 0 END) AS done_count
     FROM shopping_lists l LEFT JOIN shopping_items s ON s.list_id = l.id
     GROUP BY l.id ORDER BY l.created_at DESC, l.id DESC LIMIT 50`);
  return c.json({ items: rows });
});

// 生成（同じ期間のリストが既にあれば 409 で知らせ、画面側で「更新（再生成）」を選べるようにする）
shopping.post('/', async (c) => {
  const body = await readJson<{ start_date?: string; end_date?: string; force_new?: boolean }>(c.req);
  const start = body.start_date ?? todayIn(c.env.APP_TZ);
  const end = body.end_date ?? addDays(start, 6);
  if (!isDateString(start) || !isDateString(end)) bad('期間を YYYY-MM-DD で指定してください。');
  const span = daysBetween(start, end);
  if (span < 0) bad('終了日は開始日以降にしてください。');
  if (span > 31) bad('期間は32日以内で指定してください。');

  if (!body.force_new) {
    const existing = await first<{ id: number }>(c.env.DB,
      'SELECT id FROM shopping_lists WHERE start_date = ?1 AND end_date = ?2 ORDER BY id DESC LIMIT 1', start, end);
    if (existing) conflict('同じ期間の買い物リストが既にあります。', { existing_id: existing.id });
  }

  const items = await computeItems(c.env.DB, start, end);
  const list = await first<{ id: number }>(c.env.DB,
    'INSERT INTO shopping_lists (start_date, end_date, created_by) VALUES (?1, ?2, ?3) RETURNING id', start, end, c.get('user'));
  if (items.length > 0) await insertItemsStmt(c.env.DB, list!.id, items, 0).run();
  return c.json({ id: list!.id, item_count: items.length }, 201);
});

shopping.get('/:id', async (c) => {
  const list = await loadList(c.env.DB, idParam(c.req.param('id')));
  if (!list) notFound('買い物リストが見つかりませんでした。');
  return c.json(list);
});

shopping.get('/:id/text', async (c) => {
  const list = await loadList(c.env.DB, idParam(c.req.param('id')));
  if (!list) notFound('買い物リストが見つかりませんでした。');
  return c.text(shoppingListText(list, list.items as never));
});

shopping.delete('/:id', async (c) => {
  await run(c.env.DB, 'DELETE FROM shopping_lists WHERE id = ?1', idParam(c.req.param('id')));
  return c.json({ ok: true });
});

/**
 * 再生成。チェック済み・家にある・手動追加は引き継ぐ。
 * 献立変更で不要になった項目のうち、チェック済み/家にあるの印が付いたものがある場合は、
 * confirm: true が無ければ削除せず、消える項目を返して画面で確認してもらう。
 */
shopping.post('/:id/regenerate', async (c) => {
  const id = idParam(c.req.param('id'));
  const body = await readJson<{ confirm?: boolean }>(c.req).catch(() => ({ confirm: false }));
  const list = await first<{ start_date: string; end_date: string }>(c.env.DB, 'SELECT start_date, end_date FROM shopping_lists WHERE id = ?1', id);
  if (!list) notFound('買い物リストが見つかりませんでした。');

  const fresh = await computeItems(c.env.DB, list.start_date, list.end_date);
  const existing = await all<{ id: number; item_key: string; name: string; checked: number; at_home: number; is_manual: number; position: number }>(c.env.DB,
    'SELECT id, item_key, name, checked, at_home, is_manual, position FROM shopping_items WHERE list_id = ?1', id);
  const byKey = new Map(existing.filter((e) => !e.is_manual).map((e) => [e.item_key, e]));
  const freshKeys = new Set(fresh.map((f) => f.item_key));
  const removed = existing.filter((e) => !e.is_manual && !freshKeys.has(e.item_key));
  const markedRemoved = removed.filter((e) => e.checked || e.at_home);

  if (markedRemoved.length > 0 && !body.confirm) {
    return c.json({
      needs_confirm: true,
      message: '献立の変更で不要になった項目のうち、チェック済み・家にありの印が付いたものが消えます。',
      removed: markedRemoved.map((e) => ({ name: e.name, checked: e.checked, at_home: e.at_home })),
    });
  }

  const db = c.env.DB;
  const stmts: D1PreparedStatement[] = [];
  const updates = fresh.filter((f) => byKey.has(f.item_key)).map((f) => ({
    id: byKey.get(f.item_key)!.id, name: f.name, category: f.category, amount_text: f.amount_text, sources_json: JSON.stringify(f.sources),
  }));
  if (updates.length > 0) {
    stmts.push(db.prepare(
      `UPDATE shopping_items SET name = u.name, category = u.category, amount_text = u.amount_text, sources_json = u.sources_json, updated_at = ?2
       FROM (SELECT json_extract(value, '$.id') AS uid, json_extract(value, '$.name') AS name, json_extract(value, '$.category') AS category,
                    json_extract(value, '$.amount_text') AS amount_text, json_extract(value, '$.sources_json') AS sources_json
             FROM json_each(?1)) AS u
       WHERE shopping_items.id = u.uid`).bind(JSON.stringify(updates), nowIso()));
  }
  if (removed.length > 0) {
    stmts.push(db.prepare('DELETE FROM shopping_items WHERE id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(removed.map((r) => r.id))));
  }
  const added = fresh.filter((f) => !byKey.has(f.item_key));
  if (added.length > 0) {
    const maxPos = existing.reduce((m, e) => Math.max(m, e.position), -1);
    stmts.push(insertItemsStmt(db, id, added, maxPos + 1));
  }
  stmts.push(db.prepare('UPDATE shopping_lists SET regenerated_at = ?2 WHERE id = ?1').bind(id, nowIso()));
  await db.batch(stmts);
  return c.json({ ok: true, added: added.length, updated: updates.length, removed: removed.length });
});

// 手動追加
shopping.post('/:id/items', async (c) => {
  const id = idParam(c.req.param('id'));
  const body = await readJson<{ name?: string; amount_text?: string; category?: string }>(c.req);
  const name = optStr(body.name, 100, '品名');
  if (!name) bad('品名を入力してください。');
  const list = await first(c.env.DB, 'SELECT id FROM shopping_lists WHERE id = ?1', id);
  if (!list) notFound('買い物リストが見つかりませんでした。');
  const row = await first<{ id: number }>(c.env.DB,
    `INSERT INTO shopping_items (list_id, item_key, name, category, amount_text, is_manual, position)
     VALUES (?1, ?2, ?3, ?4, ?5, 1, (SELECT COALESCE(MAX(position) + 1, 0) FROM shopping_items WHERE list_id = ?1)) RETURNING id`,
    id, `manual:${crypto.randomUUID()}`, name, isCategory(body.category) ? body.category : 'その他', optStr(body.amount_text, 50, '分量'));
  return c.json({ id: row!.id }, 201);
});

// チェック・家にある・品名などの更新
shopping.patch('/:id/items/:itemId', async (c) => {
  const listId = idParam(c.req.param('id'));
  const itemId = idParam(c.req.param('itemId'));
  const body = await readJson<Record<string, unknown>>(c.req);
  const sets: string[] = [];
  const binds: unknown[] = [itemId, listId];
  const set = (col: string, v: unknown) => { binds.push(v); sets.push(`${col} = ?${binds.length}`); };
  if ('checked' in body) { set('checked', body.checked ? 1 : 0); set('checked_by', body.checked ? c.get('user') : null); }
  if ('at_home' in body) set('at_home', body.at_home ? 1 : 0);
  if ('name' in body) { const n = optStr(body.name, 100, '品名'); if (!n) bad('品名を入力してください。'); set('name', n); }
  if ('amount_text' in body) set('amount_text', optStr(body.amount_text, 50, '分量'));
  if ('category' in body) { if (!isCategory(body.category)) bad('カテゴリが正しくありません。'); set('category', body.category); }
  if (sets.length === 0) bad('変更する項目がありません。');
  set('updated_at', nowIso());
  const res = await run(c.env.DB, `UPDATE shopping_items SET ${sets.join(', ')} WHERE id = ?1 AND list_id = ?2`, ...binds);
  if (!res.meta.changes) notFound('項目が見つかりませんでした。');
  return c.json({ ok: true });
});

shopping.delete('/:id/items/:itemId', async (c) => {
  await run(c.env.DB, 'DELETE FROM shopping_items WHERE id = ?1 AND list_id = ?2', idParam(c.req.param('itemId')), idParam(c.req.param('id')));
  return c.json({ ok: true });
});
