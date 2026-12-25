import { api, el, clear, shell, showError, toast, confirmSheet } from './core.js';

const { main } = shell({ title: 'その他', tab: 'settings' });

const TABLE_ORDER = ['ingredients', 'ingredient_aliases', 'recipes', 'recipe_ingredients', 'recipe_steps', 'tags',
  'recipe_tags', 'meal_entries', 'shopping_lists', 'shopping_items'];
const TABLE_LABEL = {
  ingredients: '材料辞書', ingredient_aliases: '別名', recipes: 'レシピ', recipe_ingredients: 'レシピの材料',
  recipe_steps: '手順', tags: 'タグ', recipe_tags: 'タグ付け', meal_entries: '献立', shopping_lists: '買い物リスト', shopping_items: '買い物項目',
};
const CHUNK = 200;

const status = el('div');
const fileInput = el('input', { type: 'file', accept: 'application/json,.json' });

async function download() {
  try {
    const res = await api('/backup/export', { raw: true });
    const blob = await res.blob();
    const name = (res.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'kondate-backup.json';
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast('バックアップをダウンロードしました');
  } catch (e) { showError(e); }
}

function validateBackup(data) {
  if (!data || data.app !== 'kondate' || !data.tables) throw new Error('こんだてのバックアップファイルではありません。');
  if (data.version !== 1) throw new Error(`対応していないバックアップの形式です（version ${data.version}）。`);
  for (const t of TABLE_ORDER) {
    if (data.tables[t] != null && !Array.isArray(data.tables[t])) throw new Error(`バックアップの ${t} が壊れています。`);
  }
}

async function restore() {
  const file = fileInput.files?.[0];
  if (!file) { toast('バックアップファイルを選んでください。', { error: true }); return; }
  let data;
  try {
    data = JSON.parse(await file.text());
    validateBackup(data);
  } catch (e) { showError(e); return; }

  const counts = TABLE_ORDER.map((t) => `${TABLE_LABEL[t]}: ${(data.tables[t] || []).length}件`);
  const ok = await confirmSheet('バックアップから復元',
    el('div', {},
      el('p', {}, '⚠️ 現在のデータをすべて削除して、バックアップの内容に置き換えます。元に戻せません。念のため先に「バックアップをダウンロード」してください。'),
      el('p', { class: 'muted small' }, `ファイル: ${file.name}（${data.exported_at || '日時不明'}）`),
      el('ul', { class: 'small' }, counts.map((c) => el('li', {}, c)))),
    'すべて置き換えて復元', { danger: true });
  if (!ok) return;

  const log = (m) => clear(status).append(el('div', { class: 'notice' }, m));
  try {
    log('既存データを削除しています…');
    await api('/backup/restore/begin', { method: 'POST', body: { confirm: 'DELETE_ALL' } });
    for (const t of TABLE_ORDER) {
      const rows = data.tables[t] || [];
      for (let i = 0; i < rows.length; i += CHUNK) {
        log(`${TABLE_LABEL[t]} を復元中… ${Math.min(i + CHUNK, rows.length)} / ${rows.length}`);
        await api('/backup/restore/rows', { method: 'POST', body: { table: t, rows: rows.slice(i, i + CHUNK) } });
      }
    }
    const { counts: after } = await api('/backup/stats');
    clear(status).append(el('div', { class: 'notice ok' }, el('strong', {}, '復元が完了しました'),
      el('ul', { class: 'small' }, TABLE_ORDER.map((t) => el('li', {}, `${TABLE_LABEL[t]}: ${after[t]}件`)))));
  } catch (e) {
    clear(status).append(el('div', { class: 'notice err' }, `復元の途中でエラーになりました: ${e.message}。もう一度同じファイルで復元をやり直してください。`));
  }
}

(async () => {
  let me = null;
  try { me = await api('/me'); } catch (e) { showError(e); }
  clear(main).append(el('div', { class: 'stack' },
    el('section', { class: 'card' },
      el('a', { class: 'btn btn-block', href: '/ingredients' }, '🥕 材料辞書（名寄せ・カテゴリ）')),
    el('section', { class: 'card stack' },
      el('h2', {}, 'バックアップ'),
      el('div', { class: 'muted small' }, 'すべてのデータ（レシピ・献立・買い物リスト・材料辞書）を JSON ファイルとして保存します。'),
      el('button', { class: 'btn-primary btn-block', onclick: download }, '⬇️ バックアップをダウンロード')),
    el('section', { class: 'card stack' },
      el('h2', {}, 'バックアップから復元'),
      el('div', { class: 'muted small' }, 'ダウンロードしたバックアップファイルから、データを丸ごと復元します。'),
      fileInput,
      el('button', { class: 'btn-danger btn-block', onclick: restore }, '復元する（現在のデータは置き換え）'),
      status),
    el('section', { class: 'card small muted' },
      me ? el('div', {}, `ログイン中: ${me.email}`) : null,
      me ? el('div', {}, `今日の日付（${me.tz}）: ${me.today}`) : null,
      el('div', {}, 'こんだて — Cloudflare Workers + D1 の無料枠で動いています。')),
  ));
})();
