// 画面側のバックアップの順序のテスト。
// iPhone の Safari で実際に起きた「保存を始めると、通信中のリクエストが中断される」を再現する。
import { afterEach, expect, it, vi } from 'vitest';
// @ts-expect-error 画面用の JS（型定義なし）
import { runBackup } from '../public/js/backup-file.js';

afterEach(() => vi.restoreAllMocks());

function iosSafari({ fail = '' } = {}) {
  const inFlight = new Map<string, (e: Error) => void>();
  const done: string[] = [];
  const aborted: string[] = [];
  const saved: { data: any; name: string }[] = [];
  let saving = false;
  const body = (path: string) => (path === '/backup/export'
    ? new Response(JSON.stringify({ app: 'kondate', tables: { recipes: [{ id: 1 }] }, image_recipe_ids: [1], image_step_ids: [5, 6] }),
      { headers: { 'content-disposition': 'attachment; filename="kondate-backup-2026-12-29.json"' } })
    : { path });
  const api = (path: string, { method = 'GET' } = {}) => new Promise<any>((resolve, reject) => {
    const key = `${method} ${path}`;
    const abort = (e: Error) => { inFlight.delete(key); aborted.push(key); reject(e); };
    if (saving) { abort(new Error('Load failed')); return; } // 保存の確認が出ている間の通信も届かない
    inFlight.set(key, abort);
    setTimeout(() => {
      if (!inFlight.delete(key)) return;
      if (path === fail) { reject(new Error('失敗')); return; }
      done.push(key);
      resolve(body(path));
    }, 1);
  });
  const save = (json: string, name: string) => {
    saving = true;
    saved.push({ data: JSON.parse(json), name });
    for (const abort of [...inFlight.values()]) abort(new Error('Load failed'));
  };
  const refresh = () => api('/backup/stats').catch(() => {});
  return { deps: { api, save, refresh }, done, aborted, saved };
}

it('保存が通信を中断する端末でも、日時の記録とパネルの更新が届く', async () => {
  const d = iosSafari();
  expect(await runBackup(d.deps)).toBe(true);
  await new Promise((r) => setTimeout(r, 10));
  expect(d.aborted).toEqual([]);
  expect(d.done.slice(-2)).toEqual(['POST /backup/complete', 'GET /backup/stats']);
  expect(d.saved).toHaveLength(1);
  expect(d.saved[0].name).toBe('kondate-backup-2026-12-29.json');
  expect(d.saved[0].data.tables).toEqual({
    recipes: [{ id: 1 }], recipe_images: [{ path: '/backup/images/1' }],
    recipe_step_images: [{ path: '/backup/step-images/5' }, { path: '/backup/step-images/6' }],
  });
});

it('画像の取得に失敗したら、記録も保存もしない', async () => {
  const d = iosSafari({ fail: '/backup/step-images/6' });
  await expect(runBackup(d.deps)).rejects.toThrow('失敗');
  expect(d.done).not.toContain('POST /backup/complete');
  expect(d.saved).toEqual([]);
});

it('記録だけ失敗したときも、ファイルは保存する', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const d = iosSafari({ fail: '/backup/complete' });
  expect(await runBackup(d.deps)).toBe(false);
  expect(d.saved).toHaveLength(1);
});
