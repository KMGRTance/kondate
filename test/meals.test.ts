// 献立の削除と取り消し（復元）の API テスト。ローカルの D1（保存しない）に実際のマイグレーションを適用して動かす。
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import app from '../src/index';

type Json = Record<string, any>;
let proxy: Awaited<ReturnType<typeof getPlatformProxy>>;
let db: D1Database;

async function call(path: string, method = 'GET', body?: unknown): Promise<{ status: number; data: Json }> {
  const res = await app.request(`http://localhost/api${path}`, {
    method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  }, { DB: db, APP_TZ: 'Asia/Tokyo', DEV_BYPASS_ACCESS: '1' });
  return { status: res.status, data: await res.json() as Json };
}
const addRecipe = async (title: string) => (await call('/recipes', 'POST', { title })).data.id as number;
const addMeal = async (body: Json) => (await call('/meals', 'POST', { date: '2026-12-20', slot: 'dinner', ...body })).data.id as number;
/** id 以外の、保存されている内容。並び順どおりに返る */
const list = async () => (await call('/meals?from=2026-12-01&to=2026-12-31')).data.items.map(({ id, ...rest }: Json) => rest);
const stats = async (id: number) => { const { cook_count, last_cooked_on } = (await call(`/recipes/${id}`)).data; return { cook_count, last_cooked_on }; };
const remove = async (id: number) => (await call(`/meals/${id}`, 'DELETE')).data.deleted;

beforeAll(async () => {
  proxy = await getPlatformProxy({ persist: false, remoteBindings: false });
  db = (proxy.env as { DB: D1Database }).DB;
  for (const file of readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort()) {
    const sql = readFileSync(`migrations/${file}`, 'utf8').replace(/--.*$/gm, '');
    await db.batch(sql.split(/;\s*$/m).map((s) => s.trim()).filter(Boolean).map((s) => db.prepare(s)));
  }
}, 60000);
afterAll(() => proxy?.dispose());
beforeEach(async () => { await db.batch([db.prepare('DELETE FROM meal_entries'), db.prepare('DELETE FROM recipes')]); });

describe('削除の取り消し', () => {
  it('「作った」の献立を、並び順・作った日時まで元通りにし、調理回数・最終調理日も戻す', async () => {
    const recipe = await addRecipe('肉じゃが');
    await addMeal({ recipe_id: recipe, status: 'cooked', date: '2026-12-10' });
    const target = await addMeal({ recipe_id: recipe, servings: 4 });
    await addMeal({ free_text: '残り物' });
    await call(`/meals/${target}`, 'PATCH', { status: 'cooked', rating: 5, memo: '濃いめ\n次は薄く' });
    await db.prepare(`UPDATE meal_entries SET cooked_at = '2026-12-20T10:00:00Z' WHERE id = ?1`).bind(target).run();
    const before = await list();
    expect(await stats(recipe)).toEqual({ cook_count: 2, last_cooked_on: '2026-12-20' });

    const deleted = await remove(target);
    expect(await list()).toHaveLength(2);
    expect(await stats(recipe)).toEqual({ cook_count: 1, last_cooked_on: '2026-12-10' });

    expect((await call('/meals', 'POST', deleted)).status).toBe(201);
    expect(await list()).toEqual(before);
    expect(await stats(recipe)).toEqual({ cook_count: 2, last_cooked_on: '2026-12-20' });
  });
  it.each(['planned', 'skipped'])('状態 %s と自由テキストも戻る', async (status) => {
    const id = await addMeal({ free_text: '外食', slot: 'lunch', servings: 3, status, memo: '駅前', rating: 3 });
    const before = await list();
    expect(before[0]).toMatchObject({ free_text: '外食', recipe_id: null, status, rating: 3, memo: '駅前', servings: 3, cooked_at: null });
    await call('/meals', 'POST', await remove(id));
    expect(await list()).toEqual(before);
  });
  it('レシピを削除して長いタイトルが残った献立も戻せる', async () => {
    const recipe = await addRecipe('長'.repeat(200));
    const id = await addMeal({ recipe_id: recipe });
    await call(`/recipes/${recipe}`, 'DELETE');
    const before = await list();
    expect((await call('/meals', 'POST', await remove(id))).status).toBe(201);
    expect(await list()).toEqual(before);
  });
  it('既に消えている献立の削除は成功し、deleted は返らない', async () => {
    expect((await call('/meals/99999', 'DELETE')).data).toEqual({ ok: true });
  });
});

describe('追加', () => {
  it('並び順を省略すると末尾に入り、評価は空になる', async () => {
    for (const free_text of ['A', 'B', 'C']) await addMeal({ free_text });
    expect((await list()).map((m: Json) => [m.free_text, m.position, m.rating])).toEqual([['A', 0, null], ['B', 1, null], ['C', 2, null]]);
  });
  it('不正な評価・並び順・作った日時は 400', async () => {
    for (const bad of [{ rating: 6 }, { rating: 0 }, { position: -1 }, { status: 'cooked', cooked_at: 'きのう' }]) {
      expect((await call('/meals', 'POST', { date: '2026-12-20', slot: 'dinner', free_text: 'A', ...bad })).status).toBe(400);
    }
    expect(await list()).toEqual([]);
  });
});
