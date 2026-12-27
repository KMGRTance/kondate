import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { all, bad, first, readJson } from '../lib/db';
import { importFromUrl, ImportError } from '../lib/recipeImport';
import { parseIngredientText } from '../lib/quantity';
import { addDays, todayIn } from '../lib/date';
import { listMeals } from './meals';

export const misc = new Hono<AppEnv>();

misc.get('/me', (c) => c.json({ email: c.get('user'), today: todayIn(c.env.APP_TZ), tz: c.env.APP_TZ }));

// ホーム: 今日・明日の献立と、直近の買い物リスト（1リクエストで取得）
misc.get('/home', async (c) => {
  const today = todayIn(c.env.APP_TZ);
  const tomorrow = addDays(today, 1);
  const [meals, latest] = await Promise.all([
    listMeals(c.env.DB, today, tomorrow),
    first(c.env.DB,
      `SELECT l.id, l.start_date, l.end_date,
              (SELECT COUNT(*) FROM shopping_items s WHERE s.list_id = l.id) AS item_count,
              (SELECT COUNT(*) FROM shopping_items s WHERE s.list_id = l.id AND (s.checked = 1 OR s.at_home = 1)) AS done_count
       FROM shopping_lists l ORDER BY l.created_at DESC, l.id DESC LIMIT 1`),
  ]);
  return c.json({ today, tomorrow, meals, latest_list: latest });
});

misc.get('/tags', async (c) => {
  const rows = await all(c.env.DB,
    `SELECT t.name, t.kind, t.color, COUNT(rt.recipe_id) AS count FROM tags t LEFT JOIN recipe_tags rt ON rt.tag_id = t.id
     GROUP BY t.id HAVING count > 0 ORDER BY count DESC, t.name`);
  return c.json({ items: rows });
});

// URL 取り込み（下書きを返すだけ。保存は編集画面で確認してから）
misc.post('/import/url', async (c) => {
  const body = await readJson<{ url?: string }>(c.req);
  if (!body.url) bad('URL を入力してください。');
  try {
    return c.json(await importFromUrl(body.url));
  } catch (e) {
    if (e instanceof ImportError) return c.json({ error: e.message, code: e.code }, 422);
    throw e;
  }
});

// 材料テキストの貼り付け解析
misc.post('/import/text', async (c) => {
  const body = await readJson<{ text?: string }>(c.req);
  const text = typeof body.text === 'string' ? body.text : '';
  if (!text.trim()) bad('材料のテキストを貼り付けてください。');
  if (text.length > 20000) bad('テキストが長すぎます（2万文字まで）。');
  return c.json({ ingredients: parseIngredientText(text) });
});
