import { Hono, type Context } from 'hono';
import type { AppEnv } from '../types';
import { all, bad, first, idParam, notFound, optInt, optStr, readJson, run } from '../lib/db';
import { amountFields } from '../lib/quantity';
import { guessCategory, isCategory } from '../lib/categorize';
import { base64ToBytes, parseImage } from '../lib/image';
import { matchFolderNames, TAG_ORDER } from '../lib/folders';
import { ingredientKey, normalizeSourceUrl, normalizeText, safeHttpUrl } from '../lib/text';
import { nowIso } from '../lib/date';

export const recipes = new Hono<AppEnv>();

const ORIGINS = ['manual', 'url', 'text', 'json', 'screenshot'] as const;

interface IngredientInput {
  group_label?: string;
  name?: string;
  amount_text?: string;
  note?: string;
  category?: string;
  raw_text?: string;
}

export interface RecipeInput {
  title?: string;
  source_url?: string | null;
  image_url?: string | null;
  /** base64 の JPEG = 登録・差し替え / null = 削除 / 省略 = 変更しない */
  uploaded_image?: string | null;
  servings?: number;
  cook_minutes?: number | null;
  memo?: string;
  is_favorite?: boolean | number;
  origin?: string;
  needs_review?: boolean | number;
  tags?: string[];
  /** 既存の手順は id を付けて送ると、並び替えや書き換えをしても手順の画像が残る。文字列だけでもよい */
  steps?: Array<string | { id?: number | null; text?: string }>;
  ingredients?: IngredientInput[];
}

interface CleanStep {
  id: number | null;
  text: string;
  plain: boolean; // 文字列だけで送られた（id を知らない呼び出し元）
}

interface CleanIngredient {
  position: number;
  group_label: string;
  name: string;
  key: string;
  amount_text: string;
  quantity: number | null;
  quantity_max: number | null;
  unit: string;
  note: string;
  category: string | null;
  raw_text: string;
}

function validate(input: RecipeInput) {
  const title = optStr(input.title, 200, 'タイトル');
  if (!title) bad('タイトルを入力してください。');
  if (input.source_url && !safeHttpUrl(input.source_url)) bad('出典URLは http:// か https:// で始まる URL にしてください。');
  if (input.image_url && !safeHttpUrl(input.image_url)) bad('画像URLは http:// か https:// で始まる URL にしてください。');
  const ingredients = Array.isArray(input.ingredients) ? input.ingredients : [];
  const steps = Array.isArray(input.steps) ? input.steps : [];
  const tags = Array.isArray(input.tags) ? input.tags : [];
  if (ingredients.length > 150) bad('材料は150行までです。');
  if (steps.length > 100) bad('手順は100ステップまでです。');
  if (tags.length > 20) bad('フォルダとタグは合わせて20個までです。');

  const cleanIngredients: CleanIngredient[] = [];
  for (const ing of ingredients) {
    const name = normalizeText(optStr(ing?.name, 100, '材料名'));
    if (!name) continue; // 空行は無視
    const amount_text = optStr(ing.amount_text, 50, '分量');
    cleanIngredients.push({
      position: cleanIngredients.length,
      group_label: optStr(ing.group_label, 20, 'グループ'),
      name,
      key: ingredientKey(name),
      amount_text,
      ...amountFields(amount_text),
      note: optStr(ing.note, 100, '備考'),
      category: isCategory(ing.category) ? ing.category : null,
      raw_text: optStr(ing.raw_text, 300, '元の表記') || [name, amount_text].filter(Boolean).join(' '),
    });
  }
  const cleanSteps: CleanStep[] = steps.map((s) => {
    const plain = s == null || typeof s !== 'object';
    return { id: plain ? null : optInt(s.id, 1, Number.MAX_SAFE_INTEGER, '手順の ID'), text: optStr(plain ? s : s.text, 2000, '手順'), plain };
  }).filter((s) => s.text);
  const cleanTags = [...new Set(tags.map((t) => normalizeText(optStr(t, 30, 'タグ'))).filter(Boolean))];

  return {
    title,
    source_url: normalizeSourceUrl(input.source_url),
    image_url: safeHttpUrl(input.image_url),
    uploaded_image: input.uploaded_image == null ? input.uploaded_image : parseImage(input.uploaded_image),
    servings: optInt(input.servings, 1, 50, '基準の人数') ?? 2,
    cook_minutes: optInt(input.cook_minutes, 0, 1440, '調理時間'),
    memo: optStr(input.memo, 5000, 'メモ'),
    is_favorite: input.is_favorite ? 1 : 0,
    origin: (ORIGINS as readonly string[]).includes(input.origin ?? '') ? input.origin! : 'manual',
    needs_review: input.needs_review ? 1 : 0,
    ingredients: cleanIngredients,
    steps: cleanSteps,
    tags: cleanTags,
  };
}

/** 材料名 → 材料マスタID の解決。無い材料はマスタへ自動登録（カテゴリは推定 or 指定）。 */
async function resolveIngredients(db: D1Database, items: CleanIngredient[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (items.length === 0) return map;
  const names = [...new Set(items.map((i) => i.name))];
  const lookup = async (list: string[]) => {
    const rows = await all<{ k: string; id: number }>(db,
      `SELECT name AS k, id FROM ingredients WHERE name IN (SELECT value FROM json_each(?1))
       UNION ALL
       SELECT alias AS k, ingredient_id AS id FROM ingredient_aliases WHERE alias IN (SELECT value FROM json_each(?1))`,
      JSON.stringify(list));
    for (const r of rows) map.set(r.k, r.id);
  };
  await lookup(names);

  const missing = names.filter((n) => !map.has(n));
  if (missing.length > 0) {
    const rows = missing.map((name) => {
      const chosen = items.find((i) => i.name === name)?.category;
      const g = guessCategory(name);
      const category = chosen ?? g.category;
      return {
        name,
        category,
        is_seasoning: chosen ? (category === '調味料' ? 1 : 0) : g.is_seasoning,
        is_staple: g.is_staple,
        is_excluded: g.is_excluded,
      };
    });
    await run(db,
      `INSERT OR IGNORE INTO ingredients (name, category, is_seasoning, is_staple, is_excluded)
       SELECT json_extract(value, '$.name'), json_extract(value, '$.category'), json_extract(value, '$.is_seasoning'),
              json_extract(value, '$.is_staple'), json_extract(value, '$.is_excluded')
       FROM json_each(?1)`,
      JSON.stringify(rows));
    await lookup(missing);
  }

  // 編集画面でカテゴリを変えた既存材料はマスタ側も更新する（全レシピで同じ扱いになる）
  const changes = items
    .filter((i) => i.category && map.has(i.name))
    .map((i) => ({ id: map.get(i.name)!, category: i.category }));
  if (changes.length > 0) {
    await run(db,
      `UPDATE ingredients SET
         is_seasoning = CASE
           WHEN c.new_category = '調味料' THEN 1
           WHEN ingredients.category = '調味料' THEN 0
           ELSE ingredients.is_seasoning END,
         category = c.new_category
       FROM (SELECT json_extract(value, '$.id') AS target_id, json_extract(value, '$.category') AS new_category FROM json_each(?1)) AS c
       WHERE ingredients.id = c.target_id AND ingredients.category <> c.new_category`,
      JSON.stringify(changes));
  }
  return map;
}

/** 送られた手順を、このレシピの既存の手順に対応づける。対応しないものは id を null（新規）にする */
export function matchSteps(existing: Array<{ id: number; text: string }>, steps: CleanStep[]): Array<{ id: number | null; text: string }> {
  const rest = new Map(existing.map((s) => [s.id, s.text]));
  const matched = steps.map(({ id, text }) => ({ id: id != null && rest.delete(id) ? id : null, text }));
  // 文字列だけで送られた手順は、文章が同じ既存の手順とみなす
  steps.forEach((s, i) => {
    if (!s.plain) return;
    const same = [...rest].find(([, text]) => text === s.text);
    if (same) { matched[i].id = same[0]; rest.delete(same[0]); }
  });
  return matched;
}

/** 子テーブル（材料・手順・タグ）を入れ替える文を作る。手順は画像が結びついているので、残すものは id を変えない */
async function childStatements(db: D1Database, recipeId: number, data: ReturnType<typeof validate>): Promise<D1PreparedStatement[]> {
  const ingMap = await resolveIngredients(db, data.ingredients);
  let tagNames = data.tags;
  if (tagNames.length > 0) {
    // 登録済みフォルダはそのまま結びつけ、無い名前だけを通常タグ（kind の既定値）として作る
    const folders = await all<{ name: string }>(db, `SELECT name FROM tags WHERE kind = 'folder'`);
    tagNames = matchFolderNames(tagNames, folders.map((f) => f.name));
    await run(db, `INSERT OR IGNORE INTO tags (name) SELECT value FROM json_each(?1)`, JSON.stringify(tagNames));
  }
  const ingRows = data.ingredients.map((i) => ({
    position: i.position, group_label: i.group_label, ingredient_id: ingMap.get(i.name) ?? null,
    display_name: i.name, amount_text: i.amount_text, quantity: i.quantity, quantity_max: i.quantity_max,
    unit: i.unit, note: i.note, raw_text: i.raw_text,
  }));
  const oldSteps = await all<{ id: number; text: string }>(db, 'SELECT id, text FROM recipe_steps WHERE recipe_id = ?1 ORDER BY position', recipeId);
  const stepRows = JSON.stringify(matchSteps(oldSteps, data.steps).map((s, position) => ({ ...s, position })));
  return [
    db.prepare('DELETE FROM recipe_ingredients WHERE recipe_id = ?1').bind(recipeId),
    db.prepare(
      `DELETE FROM recipe_steps WHERE recipe_id = ?1
         AND id NOT IN (SELECT json_extract(value, '$.id') FROM json_each(?2) WHERE json_extract(value, '$.id') IS NOT NULL)`).bind(recipeId, stepRows),
    db.prepare(
      `UPDATE recipe_steps SET position = s.new_position, text = s.new_text
       FROM (SELECT json_extract(value, '$.id') AS target_id, json_extract(value, '$.position') AS new_position,
                    json_extract(value, '$.text') AS new_text FROM json_each(?2)) AS s
       WHERE recipe_steps.id = s.target_id AND recipe_steps.recipe_id = ?1`).bind(recipeId, stepRows),
    db.prepare('DELETE FROM recipe_tags WHERE recipe_id = ?1').bind(recipeId),
    db.prepare(
      `INSERT INTO recipe_ingredients (recipe_id, position, group_label, ingredient_id, display_name, amount_text, quantity, quantity_max, unit, note, raw_text)
       SELECT ?1, json_extract(value, '$.position'), json_extract(value, '$.group_label'), json_extract(value, '$.ingredient_id'),
              json_extract(value, '$.display_name'), json_extract(value, '$.amount_text'), json_extract(value, '$.quantity'),
              json_extract(value, '$.quantity_max'), json_extract(value, '$.unit'), json_extract(value, '$.note'), json_extract(value, '$.raw_text')
       FROM json_each(?2)`).bind(recipeId, JSON.stringify(ingRows)),
    db.prepare(
      `INSERT INTO recipe_steps (recipe_id, position, text)
       SELECT ?1, json_extract(value, '$.position'), json_extract(value, '$.text') FROM json_each(?2)
       WHERE json_extract(value, '$.id') IS NULL`).bind(recipeId, stepRows),
    db.prepare(
      `INSERT INTO recipe_tags (recipe_id, tag_id) SELECT ?1, id FROM tags WHERE name IN (SELECT value FROM json_each(?2))`).bind(recipeId, JSON.stringify(tagNames)),
  ];
}

/** アップロード画像の登録・差し替え・削除。指定が無ければ何もしない */
function imageStatements(db: D1Database, recipeId: number, image: string | null | undefined): D1PreparedStatement[] {
  if (image === undefined) return [];
  if (image === null) return [db.prepare('DELETE FROM recipe_images WHERE recipe_id = ?1').bind(recipeId)];
  return [db.prepare(
    `INSERT INTO recipe_images (recipe_id, version, created_at, data) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT (recipe_id) DO UPDATE SET version = excluded.version, created_at = excluded.created_at, data = excluded.data`)
    .bind(recipeId, crypto.randomUUID(), nowIso(), image)];
}

/** アップロード画像の表示URL（無ければ NULL）。recipes を r、recipe_images を im として結合した SELECT で使う */
const UPLOADED_IMAGE_URL = `'/api/recipes/' || im.recipe_id || '/image?v=' || im.version AS uploaded_image_url`;

/** 手順の画像の表示URL（無ければ NULL）。recipe_steps を s、recipe_step_images を im として結合した SELECT で使う */
const STEP_IMAGE_URL = `'/api/recipes/' || s.recipe_id || '/steps/' || s.id || '/image?v=' || im.version AS image_url`;

/** 保存後の手順の id（並び順どおり）。画面はこれを使って手順の画像を1枚ずつ送る */
const stepIds = async (db: D1Database, recipeId: number) =>
  (await all<{ id: number }>(db, 'SELECT id FROM recipe_steps WHERE recipe_id = ?1 ORDER BY position', recipeId)).map((s) => s.id);

interface TagDetail { id: number; name: string; kind: 'folder' | 'tag'; color: string | null }

/** tags は名前の配列（従来どおり）、tag_details は種別・色付き。並びは同じ */
const tagFields = (rows: TagDetail[]) => ({
  tags: rows.map((t) => t.name),
  tag_details: rows.map(({ id, name, kind, color }) => ({ id, name, kind, color })),
});

export async function createRecipe(db: D1Database, input: RecipeInput, user: string): Promise<number> {
  const data = validate(input);
  const row = await first<{ id: number }>(db,
    `INSERT INTO recipes (title, source_url, image_url, servings, cook_minutes, memo, is_favorite, origin, needs_review, updated_by)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) RETURNING id`,
    data.title, data.source_url, data.image_url, data.servings, data.cook_minutes, data.memo,
    data.is_favorite, data.origin, data.needs_review, user);
  const id = row!.id;
  try {
    await db.batch([...await childStatements(db, id, data), ...imageStatements(db, id, data.uploaded_image)]);
  } catch (e) {
    await run(db, 'DELETE FROM recipes WHERE id = ?1', id); // 中途半端なレシピを残さない
    throw e;
  }
  return id;
}

export async function getRecipe(db: D1Database, id: number) {
  const [recipeRes, ingRes, stepRes, tagRes] = await db.batch([
    db.prepare(`SELECT r.*, ${UPLOADED_IMAGE_URL} FROM recipes r LEFT JOIN recipe_images im ON im.recipe_id = r.id WHERE r.id = ?1`).bind(id),
    db.prepare(
      `SELECT ri.*, i.name AS ingredient_name, i.category, i.is_seasoning, i.is_staple, i.is_excluded
       FROM recipe_ingredients ri LEFT JOIN ingredients i ON i.id = ri.ingredient_id
       WHERE ri.recipe_id = ?1 ORDER BY ri.position`).bind(id),
    db.prepare(
      `SELECT s.id, s.text, ${STEP_IMAGE_URL} FROM recipe_steps s LEFT JOIN recipe_step_images im ON im.step_id = s.id
       WHERE s.recipe_id = ?1 ORDER BY s.position`).bind(id),
    db.prepare(`SELECT t.id, t.name, t.kind, t.color FROM recipe_tags rt JOIN tags t ON t.id = rt.tag_id WHERE rt.recipe_id = ?1 ORDER BY ${TAG_ORDER}`).bind(id),
  ]);
  const recipe = recipeRes.results?.[0] as Record<string, unknown> | undefined;
  if (!recipe) return null;
  return {
    ...recipe,
    ingredients: ingRes.results ?? [],
    steps: (stepRes.results as Array<{ text: string }>).map((s) => s.text),
    step_details: stepRes.results ?? [], // steps と同じ並びで、id と画像の URL 付き
    ...tagFields(tagRes.results as unknown as TagDetail[]),
  };
}

// 一覧・検索
recipes.get('/', async (c) => {
  const q = c.req.query('q')?.trim();
  const ingredient = c.req.query('ingredient')?.trim();
  const tag = c.req.query('tag')?.trim();
  const fav = c.req.query('fav') === '1';
  const review = c.req.query('review') === '1';
  const untagged = c.req.query('untagged') === '1'; // 未分類 = フォルダが1つも付いていない（通常タグだけのものも含む）
  const sort = c.req.query('sort') ?? 'recent';
  const limit = Math.min(Math.max(Number(c.req.query('limit')) || 50, 1), 100);
  const offset = Math.max(Number(c.req.query('offset')) || 0, 0);

  const where: string[] = [];
  const binds: unknown[] = [];
  const bind = (v: unknown) => { binds.push(v); return `?${binds.length}`; };
  if (q) { const p = bind(`%${q}%`); where.push(`(r.title LIKE ${p} OR r.memo LIKE ${p})`); }
  if (ingredient) {
    const p = bind(`%${normalizeText(ingredient)}%`);
    where.push(`EXISTS (SELECT 1 FROM recipe_ingredients ri LEFT JOIN ingredients i ON i.id = ri.ingredient_id
      WHERE ri.recipe_id = r.id AND (ri.display_name LIKE ${p} OR i.name LIKE ${p}
        OR ri.ingredient_id IN (SELECT ingredient_id FROM ingredient_aliases WHERE alias LIKE ${p})))`);
  }
  if (tag) where.push(`EXISTS (SELECT 1 FROM recipe_tags rt JOIN tags t ON t.id = rt.tag_id WHERE rt.recipe_id = r.id AND t.name = ${bind(tag)})`);
  if (fav) where.push('r.is_favorite = 1');
  if (review) where.push('r.needs_review = 1');
  if (untagged) where.push(`NOT EXISTS (SELECT 1 FROM recipe_tags rt JOIN tags t ON t.id = rt.tag_id WHERE rt.recipe_id = r.id AND t.kind = 'folder')`);

  const orderBy: Record<string, string> = {
    recent: 'r.updated_at DESC',
    last_cooked: 'r.last_cooked_on IS NULL, r.last_cooked_on DESC, r.id DESC',
    least_recent: 'r.last_cooked_on IS NOT NULL, r.last_cooked_on ASC, r.id DESC', // 久しぶり順（未調理が先）
    count: 'r.cook_count DESC, r.last_cooked_on DESC',
    title: 'r.title COLLATE NOCASE ASC',
  };
  const sql = `SELECT r.id, r.title, r.image_url, r.servings, r.cook_minutes, r.is_favorite, r.needs_review,
      r.last_cooked_on, r.cook_count, r.source_url, r.origin, ${UPLOADED_IMAGE_URL}
    FROM recipes r LEFT JOIN recipe_images im ON im.recipe_id = r.id ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY ${orderBy[sort] ?? orderBy.recent}
    LIMIT ${bind(limit + 1)} OFFSET ${bind(offset)}`;
  const rows = await all<Record<string, unknown> & { id: number }>(c.env.DB, sql, ...binds);
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);

  // ページ分のタグを1クエリで取得（N+1 を避ける）
  const tagRows = page.length
    ? await all<TagDetail & { recipe_id: number }>(c.env.DB,
      `SELECT rt.recipe_id, t.id, t.name, t.kind, t.color FROM recipe_tags rt JOIN tags t ON t.id = rt.tag_id
       WHERE rt.recipe_id IN (SELECT value FROM json_each(?1)) ORDER BY ${TAG_ORDER}`, JSON.stringify(page.map((r) => r.id)))
    : [];
  const tagsBy = new Map<number, TagDetail[]>();
  for (const t of tagRows) tagsBy.set(t.recipe_id, [...(tagsBy.get(t.recipe_id) ?? []), t]);

  return c.json({ items: page.map((r) => ({ ...r, ...tagFields(tagsBy.get(r.id) ?? []) })), has_more: hasMore });
});

// 重複チェック（同じ出典URL / 同じタイトル）
recipes.get('/duplicates', async (c) => {
  const url = normalizeSourceUrl(c.req.query('url'));
  const title = c.req.query('title')?.trim() ?? '';
  const exclude = Number(c.req.query('exclude')) || 0;
  if (!url && !title) return c.json({ items: [] });
  const rows = await all(c.env.DB,
    `SELECT id, title, source_url, CASE WHEN source_url = ?1 THEN 'url' ELSE 'title' END AS reason
     FROM recipes WHERE id <> ?3 AND ((?1 IS NOT NULL AND source_url = ?1) OR (?2 <> '' AND title = ?2)) LIMIT 10`,
    url, title, exclude);
  return c.json({ items: rows });
});

recipes.get('/:id', async (c) => {
  const recipe = await getRecipe(c.env.DB, idParam(c.req.param('id')));
  if (!recipe) notFound('レシピが見つかりませんでした。削除された可能性があります。');
  return c.json(recipe);
});

/** アップロード画像の本体を返す */
function imageResponse(c: Context<AppEnv>, row: { version: string; data: string } | null) {
  if (!row) notFound('画像が見つかりませんでした。');
  c.header('Content-Type', 'image/jpeg');
  c.header('X-Content-Type-Options', 'nosniff');
  // 差し替えると URL の v が変わるので、同じ URL の画像は端末に残してよい（D1 と Worker の利用を減らす）
  if (c.req.query('v') === row.version) c.header('Cache-Control', 'private, max-age=31536000, immutable');
  return c.body(base64ToBytes(row.data));
}

recipes.get('/:id/image', async (c) => imageResponse(c, await first(c.env.DB,
  'SELECT version, data FROM recipe_images WHERE recipe_id = ?1', idParam(c.req.param('id')))));

recipes.get('/:id/steps/:stepId/image', async (c) => imageResponse(c, await first(c.env.DB,
  `SELECT im.version, im.data FROM recipe_step_images im JOIN recipe_steps s ON s.id = im.step_id
   WHERE s.recipe_id = ?1 AND s.id = ?2`, idParam(c.req.param('id')), idParam(c.req.param('stepId')))));

// 手順の画像の登録・差し替え（base64 の JPEG）と削除（null）。
// 全手順分をレシピの保存と一緒に送ると、1リクエストの CPU 時間（10ms）を超えかねないため、1枚ずつ受け取る。
recipes.put('/:id/steps/:stepId/image', async (c) => {
  const recipeId = idParam(c.req.param('id'));
  const stepId = idParam(c.req.param('stepId'));
  const { image } = await readJson<{ image?: string | null }>(c.req);
  const data = image === null ? null : parseImage(image);
  const step = await first(c.env.DB, 'SELECT id FROM recipe_steps WHERE id = ?1 AND recipe_id = ?2', stepId, recipeId);
  if (!step) notFound('手順が見つかりませんでした。ほかの端末で変更された可能性があります。');
  if (data === null) await run(c.env.DB, 'DELETE FROM recipe_step_images WHERE step_id = ?1', stepId);
  else {
    await run(c.env.DB,
      `INSERT INTO recipe_step_images (step_id, version, created_at, data) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (step_id) DO UPDATE SET version = excluded.version, created_at = excluded.created_at, data = excluded.data`,
      stepId, crypto.randomUUID(), nowIso(), data);
  }
  return c.json({ ok: true });
});

recipes.post('/', async (c) => {
  const id = await createRecipe(c.env.DB, await readJson<RecipeInput>(c.req), c.get('user'));
  return c.json({ id, step_ids: await stepIds(c.env.DB, id) }, 201);
});

recipes.put('/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  const data = validate(await readJson<RecipeInput>(c.req));
  const exists = await first(c.env.DB, 'SELECT id FROM recipes WHERE id = ?1', id);
  if (!exists) notFound('レシピが見つかりませんでした。削除された可能性があります。');
  const children = await childStatements(c.env.DB, id, data);
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE recipes SET title = ?2, source_url = ?3, image_url = ?4, servings = ?5, cook_minutes = ?6, memo = ?7,
         is_favorite = ?8, needs_review = ?9, updated_at = ?10, updated_by = ?11 WHERE id = ?1`)
      .bind(id, data.title, data.source_url, data.image_url, data.servings, data.cook_minutes, data.memo,
        data.is_favorite, data.needs_review, nowIso(), c.get('user')),
    ...children,
    ...imageStatements(c.env.DB, id, data.uploaded_image),
  ]);
  return c.json({ id, step_ids: await stepIds(c.env.DB, id) });
});

recipes.patch('/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  const body = await readJson<{ is_favorite?: boolean; needs_review?: boolean }>(c.req);
  const sets: string[] = [];
  const binds: unknown[] = [id];
  if ('is_favorite' in body) { binds.push(body.is_favorite ? 1 : 0); sets.push(`is_favorite = ?${binds.length}`); }
  if ('needs_review' in body) { binds.push(body.needs_review ? 1 : 0); sets.push(`needs_review = ?${binds.length}`); }
  if (sets.length === 0) bad('変更する項目がありません。');
  const res = await run(c.env.DB, `UPDATE recipes SET ${sets.join(', ')} WHERE id = ?1`, ...binds);
  if (!res.meta.changes) notFound('レシピが見つかりませんでした。');
  return c.json({ ok: true });
});

recipes.delete('/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  // 献立に使われていた場合は、タイトルを自由テキストとして残してから削除する
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE meal_entries SET free_text = COALESCE(free_text, (SELECT title FROM recipes WHERE id = ?1)), recipe_id = NULL
       WHERE recipe_id = ?1`).bind(id),
    c.env.DB.prepare('DELETE FROM recipes WHERE id = ?1').bind(id),
  ]);
  return c.json({ ok: true });
});
