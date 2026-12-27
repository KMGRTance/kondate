// フォルダまわりの API テスト。ローカルの D1（保存しない）に実際のマイグレーションを適用して動かす。
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import app from '../src/index';
import { INITIAL_FOLDERS, matchFolderNames, parseColor } from '../src/lib/folders';

type Json = Record<string, any>;
let proxy: Awaited<ReturnType<typeof getPlatformProxy>>;
let db: D1Database;

async function applySql(file: string) {
  const sql = readFileSync(`migrations/${file}`, 'utf8').replace(/--.*$/gm, '');
  await db.batch(sql.split(/;\s*$/m).map((s) => s.trim()).filter(Boolean).map((s) => db.prepare(s)));
}

async function call(path: string, method = 'GET', body?: unknown): Promise<{ status: number; data: Json }> {
  const res = await app.request(`http://localhost/api${path}`, {
    method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  }, { DB: db, APP_TZ: 'Asia/Tokyo', DEV_BYPASS_ACCESS: '1' });
  return { status: res.status, data: await res.json() as Json };
}
const add = async (title: string, tags: string[], extra: Json = {}) => (await call('/recipes', 'POST', { title, tags, ...extra })).data.id as number;
const titles = async (query: string) => (await call(`/recipes?${query}`)).data.items.map((r: Json) => r.title).sort();
const folder = async (name: string) => (await call('/folders')).data.items.find((f: Json) => f.name === name);

/** 画面（settings.js）と同じ順で復元する */
async function restore(tables: Record<string, unknown[]>) {
  expect((await call('/backup/restore/begin', 'POST', { confirm: 'DELETE_ALL' })).status).toBe(200);
  for (const [table, rows] of Object.entries(tables)) expect((await call('/backup/restore/rows', 'POST', { table, rows })).status).toBe(200);
  return (await call('/backup/restore/finish', 'POST')).data;
}

let preserved: Json[];
beforeAll(async () => {
  proxy = await getPlatformProxy({ persist: false, remoteBindings: false });
  db = (proxy.env as { DB: D1Database }).DB;
  const files = readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort();
  for (const f of files.filter((x) => x < '0003')) await applySql(f);
  // 0003 を当てる前からあるタグ
  await db.batch([
    `INSERT INTO recipes (id, title) VALUES (1, '既存')`,
    `INSERT INTO tags (id, name) VALUES (5, '主菜'), (6, '副菜'), (7, '豚ロース(厚切り)')`,
    `INSERT INTO recipe_tags VALUES (1, 5), (1, 6), (1, 7)`,
  ].map((s) => db.prepare(s)));
  for (const f of files.filter((x) => x >= '0003')) await applySql(f);
  preserved = (await db.prepare('SELECT t.id, t.name, t.kind FROM recipe_tags rt JOIN tags t ON t.id = rt.tag_id ORDER BY t.id').all<Json>()).results;
}, 60000);
afterAll(() => proxy?.dispose());

beforeEach(async () => {
  await db.batch([
    db.prepare('DELETE FROM recipes'),
    db.prepare(`DELETE FROM tags WHERE kind = 'tag' OR sort_order > 20`),
    ...INITIAL_FOLDERS.map(([n, c]) => db.prepare('UPDATE tags SET color = ?2 WHERE name = ?1').bind(n, c)),
  ]);
});

describe('マイグレーション', () => {
  it('同名の既存タグは id と結びつきを保ったままフォルダになり、他は通常タグのまま', () => {
    expect(preserved).toEqual([
      { id: 5, name: '主菜', kind: 'tag' }, { id: 6, name: '副菜', kind: 'folder' }, { id: 7, name: '豚ロース（厚切り）', kind: 'folder' },
    ]);
  });
  it('初期フォルダ20件が指定の順・色で、0件でも返る', async () => {
    const { data } = await call('/folders');
    expect(data.items.map((f: Json) => [f.name, f.color])).toEqual(INITIAL_FOLDERS);
    expect(data.items.map((f: Json) => f.sort_order)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(data).toMatchObject({ favorite_count: 0, untagged_count: 0 });
  });
});

describe('件数と絞り込み', () => {
  it('件数・未分類・お気に入り・タグの並び', async () => {
    await add('A', ['時短', '汁物', '牛肉'], { is_favorite: true });
    await add('B', ['主菜']);
    await add('C', []);
    const { data } = await call('/folders');
    expect(data).toMatchObject({ favorite_count: 1, untagged_count: 2 });
    expect((await folder('牛肉')).count).toBe(1);
    expect(await titles('untagged=1')).toEqual(['B', 'C']);
    expect(await titles('fav=1')).toEqual(['A']);
    expect(await titles(`tag=${encodeURIComponent('牛肉')}`)).toEqual(['A']);
    const a = (await call('/recipes?q=A')).data.items[0];
    expect(a.tags).toEqual(['牛肉', '汁物', '時短']); // フォルダは並び順、通常タグは後
    expect(a.tag_details.map((t: Json) => t.kind)).toEqual(['folder', 'folder', 'tag']);
    expect((await call(`/recipes/${a.id}`)).data.tags).toEqual(a.tags);
  });
  it('保存してもフォルダの種別は変わらず、括弧の全角・半角で二重に作られない', async () => {
    const id = await add('厚切り', ['豚ロース（厚切り）', '豚ロース(厚切り)', '新タグ']);
    expect((await call(`/recipes/${id}`)).data.tag_details).toMatchObject([
      { name: '豚ロース（厚切り）', kind: 'folder', color: '#e58a8a' }, { name: '新タグ', kind: 'tag', color: null }]);
    await call(`/recipes/${id}`, 'PUT', { title: '厚切り', tags: [] });
    expect((await folder('豚ロース（厚切り）')).count).toBe(0);
    expect((await call('/folders')).data.untagged_count).toBe(1);
  });
});

describe('フォルダの作成と色変更', () => {
  it('末尾に作成され、既存の名前は日本語エラーになる', async () => {
    const made = await call('/folders', 'POST', { name: '鍋もの', color: '#B39DDB' });
    expect(made).toMatchObject({ status: 201, data: { name: '鍋もの', color: '#b39ddb', sort_order: 21, count: 0 } });
    expect((await call('/folders', 'POST', { name: '牛肉' })).data.error).toContain('既にあります');
    await add('B', ['主菜']);
    const dup = await call('/folders', 'POST', { name: '主菜' });
    expect(dup.status).toBe(409);
    expect(dup.data.error).toContain('通常のタグ');
    expect(await folder('主菜')).toBeUndefined();
    expect((await call('/folders', 'POST', { name: ' ' })).status).toBe(400);
  });
  it('色は #rrggbb だけ、フォルダだけ変更できる', async () => {
    const { id } = await folder('牛肉');
    expect((await call(`/folders/${id}`, 'PATCH', { color: '#123ABC' })).status).toBe(200);
    expect((await folder('牛肉')).color).toBe('#123abc');
    for (const color of ['red', '#fff', '#12345g', '#1234567', null, 1]) expect((await call(`/folders/${id}`, 'PATCH', { color })).status).toBe(400);
    const recipe = await add('B', ['主菜']);
    const tag = (await call(`/recipes/${recipe}`)).data.tag_details[0];
    expect((await call(`/folders/${tag.id}`, 'PATCH', { color: '#123abc' })).data.error).toContain('通常のタグ');
    expect((await call('/folders/99999', 'PATCH', { color: '#123abc' })).status).toBe(404);
  });
});

describe('バックアップ', () => {
  it('種別・色・並び順を保って復元できる', async () => {
    await add('A', ['牛肉', '時短']);
    await call('/folders', 'POST', { name: '鍋もの', color: '#b39ddb' });
    await call(`/folders/${(await folder('牛肉')).id}`, 'PATCH', { color: '#5a5a5a' });
    const before = (await call('/backup/export')).data;
    expect(await restore(before.tables)).toEqual({ folders_added: 0 });
    expect((await call('/backup/export')).data.tables).toEqual(before.tables);
  });
  it('旧形式でもエラーにならず、初期フォルダに結びつく', async () => {
    await add('A', ['牛肉', '時短', '豚ロース（厚切り）']);
    const { tables } = (await call('/backup/export')).data;
    // 旧形式: id と name だけで、使われたことのあるタグしか無い。括弧は半角で保存されていた
    tables.tags = tables.tags.filter((t: Json) => ['牛肉', '時短', '豚ロース（厚切り）'].includes(t.name))
      .map((t: Json) => ({ id: t.id, name: t.name.replace('（', '(').replace('）', ')') }));
    expect(await restore(tables)).toEqual({ folders_added: 20 });
    expect((await call('/folders')).data.items.map((f: Json) => [f.name, f.color, f.count]))
      .toEqual(INITIAL_FOLDERS.map(([n, c]) => [n, c, ['牛肉', '豚ロース（厚切り）'].includes(n) ? 1 : 0]));
    expect((await call('/recipes')).data.items[0].tags).toEqual(['牛肉', '豚ロース（厚切り）', '時短']);
  });
});

it('名前と色の小物', () => {
  expect(matchFolderNames(['豚ロース(厚切り)', '時短', '時短'], ['豚ロース（厚切り）'])).toEqual(['豚ロース（厚切り）', '時短']);
  expect(parseColor('#ABCDEF')).toBe('#abcdef');
  expect(parseColor('#abcdef;')).toBeNull();
});
