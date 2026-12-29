// バックアップファイルの作成から保存までの順序。画面に依存させず、test/backup-file.test.ts で確かめる。

/**
 * iPhone の Safari は、ファイルの保存（a[download] のクリック）が始まると、その時に通信中のリクエストを中断する。
 * そのため通信はすべて save より前に終わらせ、save を必ず最後にする。
 * 画像の取得に失敗したら例外を投げ、記録も保存もしない。記録だけの失敗ならファイルは保存する。
 * 戻り値は、最終バックアップ日時を記録できたかどうか。
 */
export async function runBackup({ api, refresh, save }) {
  const res = await api('/backup/export', { raw: true });
  const { image_recipe_ids: imageIds, image_step_ids: stepImageIds, ...data } = await res.json();
  data.tables.recipe_images = [];
  for (const id of imageIds) data.tables.recipe_images.push(await api(`/backup/images/${id}`));
  data.tables.recipe_step_images = [];
  for (const id of stepImageIds) data.tables.recipe_step_images.push(await api(`/backup/step-images/${id}`));
  const json = JSON.stringify(data);
  const name = (res.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'kondate-backup.json';

  let recorded = true;
  try {
    await api('/backup/complete', { method: 'POST' });
  } catch (e) {
    console.error(e);
    recorded = false;
  }
  await refresh();
  save(json, name);
  return recorded;
}
