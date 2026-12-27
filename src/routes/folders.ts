import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { all, bad, conflict, first, idParam, notFound, optStr, readJson, run } from '../lib/db';
import { DEFAULT_FOLDER_COLOR, parseColor } from '../lib/folders';
import { normalizeText } from '../lib/text';

export const folders = new Hono<AppEnv>();

const COLOR_ERROR = '色は「#e58a8a」のような # と6桁の英数字（0〜9、a〜f）で指定してください。';

// 一覧（0件のフォルダも含む）と、お気に入り・未分類の件数
folders.get('/', async (c) => {
  const [items, counts] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT t.id, t.name, COALESCE(t.color, '${DEFAULT_FOLDER_COLOR}') AS color, t.sort_order, COUNT(rt.recipe_id) AS count
       FROM tags t LEFT JOIN recipe_tags rt ON rt.tag_id = t.id
       WHERE t.kind = 'folder' GROUP BY t.id ORDER BY t.sort_order IS NULL, t.sort_order, t.id`),
    c.env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM recipes WHERE is_favorite = 1) AS favorite_count,
              (SELECT COUNT(*) FROM recipes WHERE id NOT IN (
                 SELECT rt.recipe_id FROM recipe_tags rt JOIN tags t ON t.id = rt.tag_id WHERE t.kind = 'folder')) AS untagged_count`),
  ]);
  return c.json({ items: items.results, ...(counts.results[0] as { favorite_count: number; untagged_count: number }) });
});

folders.post('/', async (c) => {
  const body = await readJson<{ name?: string; color?: string }>(c.req);
  const name = optStr(body.name, 30, 'フォルダ名');
  if (!name) bad('フォルダ名を入力してください。');
  const color = body.color == null ? DEFAULT_FOLDER_COLOR : parseColor(body.color);
  if (!color) bad(COLOR_ERROR);
  // 全角・半角などの表記だけが違う名前も同じ名前とみなす
  const key = normalizeText(name);
  const same = (await all<{ name: string; kind: string }>(c.env.DB, 'SELECT name, kind FROM tags')).find((t) => normalizeText(t.name) === key);
  if (same?.kind === 'folder') conflict(`「${same.name}」というフォルダは既にあります。`);
  if (same) conflict(`「${same.name}」は通常のタグとして既に使われているため、フォルダにできません。別の名前にしてください。`);
  const row = await first(c.env.DB,
    `INSERT INTO tags (name, kind, color, sort_order)
     SELECT ?1, 'folder', ?2, COALESCE(MAX(sort_order), 0) + 1 FROM tags WHERE kind = 'folder'
     RETURNING id, name, color, sort_order`, name, color);
  return c.json({ ...row, count: 0 }, 201);
});

// 色の変更
folders.patch('/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  const color = parseColor((await readJson<{ color?: string }>(c.req)).color);
  if (!color) bad(COLOR_ERROR);
  const tag = await first<{ kind: string }>(c.env.DB, 'SELECT kind FROM tags WHERE id = ?1', id);
  if (!tag) notFound('フォルダが見つかりませんでした。');
  if (tag.kind !== 'folder') bad('通常のタグの色は変更できません。');
  await run(c.env.DB, `UPDATE tags SET color = ?2 WHERE id = ?1 AND kind = 'folder'`, id, color);
  return c.json({ id, color });
});
