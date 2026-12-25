import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { all, bad, conflict, first, idParam, notFound, optStr, readJson, run } from '../lib/db';
import { guessCategory, isCategory } from '../lib/categorize';
import { normalizeText } from '../lib/text';

export const ingredients = new Hono<AppEnv>();

ingredients.get('/', async (c) => {
  const rows = await all<Record<string, unknown> & { aliases: string | null }>(c.env.DB,
    `SELECT i.id, i.name, i.category, i.is_seasoning, i.is_staple, i.is_excluded,
            (SELECT json_group_array(alias) FROM ingredient_aliases a WHERE a.ingredient_id = i.id) AS aliases,
            (SELECT COUNT(DISTINCT recipe_id) FROM recipe_ingredients ri WHERE ri.ingredient_id = i.id) AS recipe_count
     FROM ingredients i ORDER BY i.category, i.name`);
  return c.json({ items: rows.map((r) => ({ ...r, aliases: r.aliases ? (JSON.parse(r.aliases) as string[]).sort() : [] })) });
});

function flags(body: Record<string, unknown>) {
  return {
    is_seasoning: body.is_seasoning ? 1 : 0,
    is_staple: body.is_staple ? 1 : 0,
    is_excluded: body.is_excluded ? 1 : 0,
  };
}

async function nameTaken(db: D1Database, name: string, exceptId = 0) {
  return first<{ id: number; kind: string }>(db,
    `SELECT id, 'name' AS kind FROM ingredients WHERE name = ?1 AND id <> ?2
     UNION ALL SELECT ingredient_id, 'alias' FROM ingredient_aliases WHERE alias = ?1 AND ingredient_id <> ?2 LIMIT 1`, name, exceptId);
}

ingredients.post('/', async (c) => {
  const body = await readJson<Record<string, unknown>>(c.req);
  const name = normalizeText(optStr(body.name, 100, '材料名'));
  if (!name) bad('材料名を入力してください。');
  if (await nameTaken(c.env.DB, name)) conflict(`「${name}」は既に辞書にあります（代表名か別名）。`);
  const g = guessCategory(name);
  const category = isCategory(body.category) ? body.category : g.category;
  const f = 'is_seasoning' in body ? flags(body) : g;
  const row = await first<{ id: number }>(c.env.DB,
    'INSERT INTO ingredients (name, category, is_seasoning, is_staple, is_excluded) VALUES (?1, ?2, ?3, ?4, ?5) RETURNING id',
    name, category, f.is_seasoning, f.is_staple, f.is_excluded);
  return c.json({ id: row!.id }, 201);
});

ingredients.put('/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  const body = await readJson<Record<string, unknown>>(c.req);
  const name = normalizeText(optStr(body.name, 100, '材料名'));
  if (!name) bad('材料名を入力してください。');
  if (!isCategory(body.category)) bad('カテゴリを選んでください。');
  const taken = await nameTaken(c.env.DB, name, id);
  if (taken) conflict(`「${name}」は別の材料の${taken.kind === 'name' ? '代表名' : '別名'}として使われています。統合する場合は「統合」を使ってください。`);
  const f = flags(body);
  const res = await run(c.env.DB,
    'UPDATE ingredients SET name = ?2, category = ?3, is_seasoning = ?4, is_staple = ?5, is_excluded = ?6 WHERE id = ?1',
    id, name, body.category, f.is_seasoning, f.is_staple, f.is_excluded);
  if (!res.meta.changes) notFound('材料が見つかりませんでした。');
  return c.json({ ok: true });
});

ingredients.delete('/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  const used = await first<{ n: number }>(c.env.DB, 'SELECT COUNT(*) AS n FROM recipe_ingredients WHERE ingredient_id = ?1', id);
  if (used && used.n > 0) conflict('この材料はレシピで使われているため削除できません。別の材料へ「統合」してください。');
  await run(c.env.DB, 'DELETE FROM ingredients WHERE id = ?1', id);
  return c.json({ ok: true });
});

ingredients.post('/:id/aliases', async (c) => {
  const id = idParam(c.req.param('id'));
  const body = await readJson<{ alias?: string }>(c.req);
  const alias = normalizeText(optStr(body.alias, 100, '別名'));
  if (!alias) bad('別名を入力してください。');
  const taken = await nameTaken(c.env.DB, alias, id);
  if (taken?.kind === 'name') {
    conflict(`「${alias}」は別の材料として登録されています。同じものなら、その材料をこちらへ「統合」してください。`, { other_id: taken.id });
  }
  if (taken) conflict(`「${alias}」は別の材料の別名として登録済みです。`);
  const self = await first(c.env.DB, 'SELECT id FROM ingredients WHERE id = ?1 AND name = ?2', id, alias);
  if (self) bad('代表名と同じ別名は登録できません。');
  await run(c.env.DB, 'INSERT OR IGNORE INTO ingredient_aliases (alias, ingredient_id) VALUES (?1, ?2)', alias, id);
  return c.json({ ok: true }, 201);
});

ingredients.delete('/:id/aliases/:alias', async (c) => {
  await run(c.env.DB, 'DELETE FROM ingredient_aliases WHERE ingredient_id = ?1 AND alias = ?2', idParam(c.req.param('id')), c.req.param('alias'));
  return c.json({ ok: true });
});

/** 統合: from_id の材料を :id へまとめ、from の代表名は :id の別名にする */
ingredients.post('/:id/merge', async (c) => {
  const id = idParam(c.req.param('id'));
  const body = await readJson<{ from_id?: number }>(c.req);
  const fromId = Number(body.from_id);
  if (!Number.isInteger(fromId) || fromId <= 0 || fromId === id) bad('統合元の材料を選んでください。');
  const [target, source] = await Promise.all([
    first(c.env.DB, 'SELECT id FROM ingredients WHERE id = ?1', id),
    first<{ name: string }>(c.env.DB, 'SELECT name FROM ingredients WHERE id = ?1', fromId),
  ]);
  if (!target || !source) notFound('材料が見つかりませんでした。');
  const db = c.env.DB;
  await db.batch([
    db.prepare('UPDATE recipe_ingredients SET ingredient_id = ?1 WHERE ingredient_id = ?2').bind(id, fromId),
    db.prepare('UPDATE shopping_items SET ingredient_id = ?1 WHERE ingredient_id = ?2').bind(id, fromId),
    db.prepare('UPDATE ingredient_aliases SET ingredient_id = ?1 WHERE ingredient_id = ?2').bind(id, fromId),
    db.prepare('DELETE FROM ingredients WHERE id = ?1').bind(fromId),
    db.prepare('INSERT OR IGNORE INTO ingredient_aliases (alias, ingredient_id) VALUES (?1, ?2)').bind(source.name, id),
  ]);
  return c.json({ ok: true });
});
