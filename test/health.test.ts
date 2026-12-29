// 設定画面「データの状態」の API テスト。ローカルの D1（保存しない）に実際のマイグレーションを適用して動かす。
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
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
const stats = async () => (await call('/backup/stats')).data;
const image = (size: number) => { const b = Buffer.alloc(size); b.set([0xff, 0xd8, 0xff]); return b.toString('base64'); };
const setBackup = (at: string) => db.prepare(`INSERT OR REPLACE INTO app_settings (key, value) VALUES ('last_backup_at', ?1)`).bind(at).run();
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString();

beforeAll(async () => {
  proxy = await getPlatformProxy({ persist: false, remoteBindings: false });
  db = (proxy.env as { DB: D1Database }).DB;
  for (const file of readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort()) {
    const sql = readFileSync(`migrations/${file}`, 'utf8').replace(/--.*$/gm, '');
    await db.batch(sql.split(/;\s*$/m).map((s) => s.trim()).filter(Boolean).map((s) => db.prepare(s)));
  }
}, 60000);
afterAll(() => proxy?.dispose());
beforeEach(async () => { await db.batch(['recipes', 'meal_entries', 'app_settings'].map((t) => db.prepare(`DELETE FROM ${t}`))); });

it('データが空でも 0 と未実施を返す', async () => {
  const { counts, health } = await stats();
  expect(counts).toMatchObject({ recipes: 0, recipe_images: 0, recipe_step_images: 0, meal_entries: 0, shopping_lists: 0 });
  expect(health).toEqual({ folders: 20, untagged: 0, needs_review: 0, image_bytes: 0, last_backup_at: null, days_since_backup: null });
});

it('未分類・要確認・画像の容量（レシピ＋手順）を数える', async () => {
  const a = (await call('/recipes', 'POST', { title: 'A', tags: ['牛肉', '副菜'], uploaded_image: image(300), steps: ['1'] })).data;
  await call('/recipes', 'POST', { title: 'B', tags: ['時短'], needs_review: true }); // 通常タグだけなら未分類
  await call('/recipes', 'POST', { title: 'C' });
  await call(`/recipes/${a.id}/steps/${a.step_ids[0]}/image`, 'PUT', { image: image(600) });
  const { counts, health } = await stats();
  expect(counts).toMatchObject({ recipes: 3, recipe_images: 1, recipe_step_images: 1 });
  expect(health).toMatchObject({ untagged: 2, needs_review: 1, image_bytes: 1200 }); // base64 で 400 + 800
  expect(health.untagged).toBe((await call('/folders')).data.untagged_count);
});

it('取り出しただけでは記録せず、完了を送ると記録・更新する', async () => {
  await call('/backup/export');
  expect((await stats()).health.last_backup_at).toBeNull();
  await setBackup(daysAgo(40));
  const done = await call('/backup/complete', 'POST');
  expect(done.status).toBe(200);
  expect((await stats()).health).toMatchObject({ last_backup_at: done.data.last_backup_at, days_since_backup: 0 });
});

it('経過日数を東京の日付で数える', async () => {
  for (const n of [1, 29, 30]) {
    await setBackup(daysAgo(n));
    expect((await stats()).health.days_since_backup).toBe(n);
  }
});

it('復元しても最終バックアップ日時は残る', async () => {
  const { last_backup_at: at } = (await call('/backup/complete', 'POST')).data;
  const { tables } = (await call('/backup/export')).data;
  expect(tables.app_settings).toBeUndefined();
  await call('/backup/restore/begin', 'POST', { confirm: 'DELETE_ALL' });
  for (const [table, rows] of Object.entries(tables)) await call('/backup/restore/rows', 'POST', { table, rows });
  await call('/backup/restore/finish', 'POST');
  expect((await stats()).health.last_backup_at).toBe(at);
});
