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

describe('手順の画像', () => {
  const detail = async (id: number) => (await call(`/recipes/${id}`)).data;
  const stepCount = async () => (await db.prepare('SELECT COUNT(*) AS n FROM recipe_step_images').first<{ n: number }>())!.n;
  const size = async (url: string) => (await (await request(url)).arrayBuffer()).byteLength;
  /** 手順 A・B・C のうち A に 100 バイト、C に 300 バイトの画像を付ける */
  async function make() {
    const { id, step_ids: s } = (await call('/recipes', 'POST', { title: 'R', steps: ['A', 'B', 'C'] })).data;
    for (const [i, n] of [[0, 100], [2, 300]]) expect((await call(`/recipes/${id}/steps/${s[i]}/image`, 'PUT', { image: b64(jpeg(n)) })).status).toBe(200);
    return { id: id as number, s: s as number[] };
  }

  it('並び替え・書き換え・途中への追加をしても、正しい手順に付いたまま', async () => {
    const { id, s } = await make();
    const before = (await detail(id)).step_details;
    expect(before.map((x: Json) => !!x.image_url)).toEqual([true, false, true]);
    const { data } = await call(`/recipes/${id}`, 'PUT', { title: 'R', steps: [{ id: s[2], text: 'C改' }, { text: '新' }, { id: s[0], text: 'A' }, { id: s[1], text: 'B' }] });
    const after = await detail(id);
    expect(after.steps).toEqual(['C改', '新', 'A', 'B']);
    expect(data.step_ids).toEqual(after.step_details.map((x: Json) => x.id));
    expect(after.step_details.map((x: Json) => x.image_url)).toEqual([before[2].image_url, null, before[0].image_url, null]);
    expect(await size(after.step_details[0].image_url)).toBe(300);
    expect(await size(after.step_details[2].image_url)).toBe(100);
  });
  it('文字列だけの保存（従来の形）でも、文章が同じ手順の画像は残る', async () => {
    const { id } = await make();
    const before = (await detail(id)).step_details;
    await call(`/recipes/${id}`, 'PUT', { title: 'R', steps: ['C', 'D', 'A'] });
    expect((await detail(id)).step_details.map((x: Json) => x.image_url)).toEqual([before[2].image_url, null, before[0].image_url]);
  });
  it('差し替え・削除、手順の削除、レシピの削除', async () => {
    const { id, s } = await make();
    const old = (await detail(id)).step_details[0].image_url;
    await call(`/recipes/${id}/steps/${s[0]}/image`, 'PUT', { image: b64(jpeg(200)) });
    const now = (await detail(id)).step_details[0].image_url;
    expect(now).not.toBe(old);
    expect(await size(now)).toBe(200);
    await call(`/recipes/${id}/steps/${s[0]}/image`, 'PUT', { image: null });
    expect((await detail(id)).step_details[0].image_url).toBeNull();
    expect(await stepCount()).toBe(1);
    await call(`/recipes/${id}`, 'PUT', { title: 'R', steps: [{ id: s[0], text: 'A' }] }); // 画像付きの C を消す
    expect(await stepCount()).toBe(0);
    await call(`/recipes/${id}/steps/${s[0]}/image`, 'PUT', { image: b64(jpeg(100)) });
    await call(`/recipes/${id}`, 'DELETE');
    expect(await stepCount()).toBe(0);
  });
  it('上限超え・形式違い・ほかのレシピの手順は受け付けない', async () => {
    const { id, s } = await make();
    const other = (await call('/recipes', 'POST', { title: 'X', steps: ['x'] })).data;
    const put = (r: number, step: number, image?: unknown) => call(`/recipes/${r}/steps/${step}/image`, 'PUT', { image });
    expect((await put(id, s[1], b64(jpeg(MAX_IMAGE_BYTES + 1)))).data.error).toContain('画像が大きすぎます');
    for (const bad of [undefined, '', 'abc', 1]) expect((await put(id, s[1], bad)).status).toBe(400);
    expect((await put(other.id, s[0], null)).status).toBe(404);
    expect((await request(`/api/recipes/${other.id}/steps/${s[0]}/image`)).status).toBe(404);
    // ほかのレシピの手順の id を送っても、その手順は動かない
    await call(`/recipes/${other.id}`, 'PUT', { title: 'X', steps: [{ id: s[0], text: '横取り' }] });
    expect((await detail(id)).steps).toEqual(['A', 'B', 'C']);
    expect((await detail(other.id)).step_details).toMatchObject([{ text: '横取り', image_url: null }]);
    expect(await stepCount()).toBe(2);
  });
  it('バックアップから復元できる', async () => {
    const { id, s } = await make();
    const before = await detail(id);
    const { tables, image_step_ids } = (await call('/backup/export')).data;
    expect(image_step_ids).toEqual([s[0], s[2]]);
    const images = await Promise.all(image_step_ids.map(async (x: number) => (await call(`/backup/step-images/${x}`)).data));
    await call('/backup/restore/begin', 'POST', { confirm: 'DELETE_ALL' });
    expect(await stepCount()).toBe(0);
    for (const [table, rows] of Object.entries({ ...tables, recipe_step_images: images })) expect((await call('/backup/restore/rows', 'POST', { table, rows })).status).toBe(200);
    expect(await detail(id)).toEqual(before);
  });
});
