// レシピ画像のアップロードの API テスト。ローカルの D1（保存しない）に実際のマイグレーションを適用して動かす。
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import app from '../src/index';
import { MAX_IMAGE_BYTES } from '../src/lib/image';

type Json = Record<string, any>;
let proxy: Awaited<ReturnType<typeof getPlatformProxy>>;
let db: D1Database;
let existing: Json; // 0004 を当てる前のレシピ

const request = (path: string, method = 'GET', body?: unknown) => app.request(`http://localhost${path}`, {
  method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
}, { DB: db, APP_TZ: 'Asia/Tokyo', DEV_BYPASS_ACCESS: '1' });
async function call(path: string, method = 'GET', body?: unknown): Promise<{ status: number; data: Json }> {
  const res = await request(`/api${path}`, method, body);
  return { status: res.status, data: await res.json() as Json };
}
const jpeg = (size: number, fill = 0) => {
  const b = Buffer.alloc(size, fill);
  b.set([0xff, 0xd8, 0xff]);
  return b;
};
const b64 = (b: Buffer) => b.toString('base64');
const count = async () => (await db.prepare('SELECT COUNT(*) AS n FROM recipe_images').first<{ n: number }>())!.n;

beforeAll(async () => {
  proxy = await getPlatformProxy({ persist: false, remoteBindings: false });
  db = (proxy.env as { DB: D1Database }).DB;
  for (const file of readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort()) {
    if (file.startsWith('0004')) {
      await db.prepare(`INSERT INTO recipes (id, title, source_url, image_url, memo) VALUES (1, '既存', 'https://example.com/r', 'https://example.com/a.jpg', 'メモ')`).run();
      existing = (await db.prepare('SELECT * FROM recipes').first<Json>())!;
    }
    const sql = readFileSync(`migrations/${file}`, 'utf8').replace(/--.*$/gm, '');
    await db.batch(sql.split(/;\s*$/m).map((s) => s.trim()).filter(Boolean).map((s) => db.prepare(s)));
  }
  expect(await db.prepare('SELECT * FROM recipes').first()).toEqual(existing); // 既存のレシピは変わらない
}, 60000);
afterAll(() => proxy?.dispose());
beforeEach(async () => { await db.prepare('DELETE FROM recipes').run(); });

describe('登録・差し替え・削除', () => {
  it('新規登録した画像を一覧・詳細・本体で取り出せる', async () => {
    const bytes = jpeg(MAX_IMAGE_BYTES, 7); // 上限ちょうど
    const created = await call('/recipes', 'POST', { title: 'A', image_url: 'https://example.com/a.jpg', uploaded_image: b64(bytes) });
    expect(created.status).toBe(201);
    const { data } = await call(`/recipes/${created.data.id}`);
    expect(data).toMatchObject({ id: created.data.id, image_url: 'https://example.com/a.jpg' });
    expect((await call('/recipes')).data.items[0].uploaded_image_url).toBe(data.uploaded_image_url);
    const res = await request(data.uploaded_image_url);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('cache-control')).toContain('immutable');
    expect(Buffer.from(await res.arrayBuffer()).equals(bytes)).toBe(true);
    expect((await request(`/api/recipes/${created.data.id}/image?v=old`)).headers.get('cache-control')).toBe('no-store');
  });
  it('指定しなければ残り、送れば差し替わり、null で消える', async () => {
    const { id } = (await call('/recipes', 'POST', { title: 'A', uploaded_image: b64(jpeg(100)) })).data;
    const url = async () => (await call(`/recipes/${id}`)).data.uploaded_image_url;
    const before = await url();
    await call(`/recipes/${id}`, 'PUT', { title: 'B' });
    expect(await url()).toBe(before);
    await call(`/recipes/${id}`, 'PUT', { title: 'B', uploaded_image: b64(jpeg(200)) });
    const after = await url();
    expect(after).not.toBe(before);
    expect((await (await request(after)).arrayBuffer()).byteLength).toBe(200);
    expect(await count()).toBe(1);
    await call(`/recipes/${id}`, 'PUT', { title: 'B', uploaded_image: null });
    expect(await url()).toBeNull();
    expect((await request(`/api/recipes/${id}/image`)).status).toBe(404);
  });
  it('レシピを削除すると画像も消える', async () => {
    const { id } = (await call('/recipes', 'POST', { title: 'A', uploaded_image: b64(jpeg(100)) })).data;
    expect(await count()).toBe(1);
    await call(`/recipes/${id}`, 'DELETE');
    expect(await count()).toBe(0);
  });
  it('上限超え・JPEG 以外は日本語エラーになり、レシピも変わらない', async () => {
    const { id } = (await call('/recipes', 'POST', { title: 'A' })).data;
    const big = await call(`/recipes/${id}`, 'PUT', { title: 'B', uploaded_image: b64(jpeg(MAX_IMAGE_BYTES + 1)) });
    expect(big.status).toBe(400);
    expect(big.data.error).toContain('画像が大きすぎます');
    for (const bad of ['', 'abc', 1, {}, b64(Buffer.from('<svg/>')), '/9j/<script>', `data:image/jpeg;base64,${b64(jpeg(10))}`]) {
      expect((await call(`/recipes/${id}`, 'PUT', { title: 'B', uploaded_image: bad })).status).toBe(400);
    }
    expect((await call(`/recipes/${id}`)).data).toMatchObject({ title: 'A', uploaded_image_url: null });
    expect((await call('/recipes', 'POST', { title: 'C', uploaded_image: 'abc' })).status).toBe(400);
    expect((await call('/recipes')).data.items).toHaveLength(1);
  });
});

it('バックアップから画像も復元できる', async () => {
  const { id } = (await call('/recipes', 'POST', { title: 'A', uploaded_image: b64(jpeg(100, 3)) })).data;
  await call('/recipes', 'POST', { title: '画像なし' });
  const before = (await call(`/recipes/${id}`)).data;
  const { tables, image_recipe_ids } = (await call('/backup/export')).data;
  expect(image_recipe_ids).toEqual([id]);
  expect(tables.recipe_images).toBeUndefined();
  const image = (await call(`/backup/images/${id}`)).data;
  await call('/backup/restore/begin', 'POST', { confirm: 'DELETE_ALL' });
  expect(await count()).toBe(0);
  for (const [table, rows] of Object.entries({ ...tables, recipe_images: [image] })) {
    expect((await call('/backup/restore/rows', 'POST', { table, rows })).status).toBe(200);
  }
  await call('/backup/restore/finish', 'POST');
  expect((await call(`/recipes/${id}`)).data).toEqual(before);
  expect((await call('/backup/stats')).data.counts.recipe_images).toBe(1);
});
