import { api, el, clear, shell, showError, toast, confirmSheet, section, cell, notice, TZ } from './core.js';

const { main } = shell({ title: '設定', tab: 'settings' });

const TABLE_ORDER = ['ingredients', 'ingredient_aliases', 'recipes', 'recipe_images', 'recipe_ingredients', 'recipe_steps', 'recipe_step_images', 'tags',
  'recipe_tags', 'meal_entries', 'shopping_lists', 'shopping_items'];
const TABLE_LABEL = {
  ingredients: '材料辞書', ingredient_aliases: '別名', recipes: 'レシピ', recipe_images: 'レシピの画像', recipe_ingredients: 'レシピの材料',
  recipe_steps: '手順', recipe_step_images: '手順の画像', tags: 'タグ', recipe_tags: 'タグ付け', meal_entries: '献立', shopping_lists: '買い物リスト', shopping_items: '買い物項目',
};
const CHUNK = 200;
const chunkOf = (table) => (table === 'recipe_images' || table === 'recipe_step_images' ? 1 : CHUNK); // 画像は1枚が大きいので1枚ずつ送る

const status = el('div');
const fileInput = el('input', { type: 'file', accept: 'application/json,.json', 'aria-label': 'バックアップファイル' });

async function download() {
  try {
    const res = await api('/backup/export', { raw: true });
    const { image_recipe_ids: imageIds, image_step_ids: stepImageIds, ...data } = await res.json();
    data.tables.recipe_images = [];
    for (const id of imageIds) data.tables.recipe_images.push(await api(`/backup/images/${id}`));
    data.tables.recipe_step_images = [];
    for (const id of stepImageIds) data.tables.recipe_step_images.push(await api(`/backup/step-images/${id}`));
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const name = (res.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'kondate-backup.json';
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (e) { showError(e); return; }
  try {
    await api('/backup/complete', { method: 'POST' });
    toast('バックアップをダウンロードしました');
  } catch (e) {
    console.error(e);
    toast('ダウンロードはできましたが、バックアップ日時を記録できませんでした。', { error: true });
  }
  loadHealth();
}

// ---------- データの状態 ----------
const DB_LIMIT = 500e6; // D1 無料枠の1データベースの上限（500MB）
const BACKUP_WARN_DAYS = 30;
const health = el('div');

/** 小数1桁。0 ではないのに 0.0 と出さない */
const approx = (n, unit) => (n === 0 ? `0${unit}` : n < 0.1 ? `0.1${unit}未満` : `約${n.toFixed(1)}${unit}`);
const warn = (text) => el('span', { class: 'badge warn' }, text);

function backupCell({ last_backup_at: at, days_since_backup: days }) {
  if (!at) return cell({ title: '最終バックアップ', value: warn('未実施') });
  const when = new Intl.DateTimeFormat('ja-JP', { timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(at));
  const ago = days <= 0 ? '今日' : `${days}日前`;
  return cell({ title: '最終バックアップ', sub: when, value: days >= BACKUP_WARN_DAYS ? warn(ago) : ago });
}

let healthSeq = 0;
async function loadHealth() {
  const my = ++healthSeq;
  const show = (footer, ...cells) => {
    if (my === healthSeq) clear(health).append(section({ title: 'データの状態', footer }, ...cells));
  };
  if (!health.firstChild) show('', el('div', { class: 'loading' }, '読み込み中…'));
  try {
    const { counts, health: h } = await api('/backup/stats');
    const num = (v) => v.toLocaleString('ja-JP');
    const n = (v) => `${num(v)}件`;
    show('画像の容量は、データベースに保存している大きさです。割合は画像だけで計算した目安で、レシピなどの文字データは含みません。',
      cell({ title: 'レシピ', value: n(counts.recipes) }),
      h.needs_review
        ? cell({ title: '要確認のレシピ', value: warn(n(h.needs_review)), href: '/recipes?view=all&review=1' })
        : cell({ title: '要確認のレシピ', value: n(0) }),
      cell({ title: 'フォルダ', value: n(h.folders) }),
      cell({ title: '未分類のレシピ', value: n(h.untagged) }),
      cell({ title: '献立', value: n(counts.meal_entries) }),
      cell({ title: '買い物リスト', value: n(counts.shopping_lists) }),
      cell({ title: 'アップロード画像', value: approx(h.image_bytes / 1e6, 'MB'),
        sub: `${num(counts.recipe_images + counts.recipe_step_images)}枚（レシピ ${num(counts.recipe_images)}・手順 ${num(counts.recipe_step_images)}）` }),
      cell({ title: '無料枠に占める画像の割合', sub: '目安。上限は500MB', value: approx(h.image_bytes / DB_LIMIT * 100, '%') }),
      backupCell(h));
  } catch (e) {
    console.error(e);
    show('', el('div', { class: 'cell', role: 'alert' }, el('span', { class: 'grow' },
      el('span', { class: 't' }, '読み込めませんでした'), el('span', { class: 's' }, e.message))),
    cell({ title: 'もう一度読み込む', kind: 'action', onclick: loadHealth }));
  }
}
// 要確認の一覧などからブラウザの「戻る」で復元されたときは、件数を取り直す
addEventListener('pageshow', (e) => { if (e.persisted) loadHealth(); });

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

  const counts = TABLE_ORDER.map((t) => `${TABLE_LABEL[t]} ${(data.tables[t] || []).length}件`).join('、');
  const ok = await confirmSheet('すべてのデータを置き換えますか？',
    el('div', {},
      el('p', {}, '現在のデータをすべて削除して、バックアップの内容に置き換えます。元に戻せません。念のため先に「バックアップをダウンロード」してください。'),
      el('p', { style: { marginTop: '8px' } }, `ファイル: ${file.name}（${data.exported_at || '日時不明'}）`),
      el('p', { style: { marginTop: '8px' } }, counts)),
    '置き換えて復元', { danger: true });
  if (!ok) return;

  const log = (m) => clear(status).append(notice('', m));
  try {
    log('既存データを削除しています…');
    await api('/backup/restore/begin', { method: 'POST', body: { confirm: 'DELETE_ALL' } });
    for (const t of TABLE_ORDER) {
      const rows = data.tables[t] || [];
      const chunk = chunkOf(t);
      for (let i = 0; i < rows.length; i += chunk) {
        log(`${TABLE_LABEL[t]} を復元中… ${Math.min(i + chunk, rows.length)} / ${rows.length}`);
        await api('/backup/restore/rows', { method: 'POST', body: { table: t, rows: rows.slice(i, i + chunk) } });
      }
    }
    await api('/backup/restore/finish', { method: 'POST' });
    const { counts: after } = await api('/backup/stats');
    clear(status).append(notice('ok', el('strong', {}, '復元が完了しました'),
      el('ul', { class: 'small' }, TABLE_ORDER.map((t) => el('li', {}, `${TABLE_LABEL[t]}: ${after[t]}件`)))));
    loadHealth();
  } catch (e) {
    loadHealth();
    clear(status).append(notice('err', `復元の途中でエラーになりました: ${e.message}。もう一度同じファイルで復元をやり直してください。`));
  }
}

loadHealth();
(async () => {
  let me = null;
  try { me = await api('/me'); } catch (e) { showError(e); }
  clear(main).append(
    section({ footer: '買い物リストの名寄せ（表記ゆれ）と、カテゴリ・表示ルールを管理します。' },
      cell({ ico: 'leaf', title: '材料辞書', href: '/ingredients' })),
    health,
    section({ title: 'バックアップ', footer: 'すべてのデータ（レシピ・画像・献立・買い物リスト・材料辞書）を JSON ファイルとして保存します。' },
      cell({ ico: 'download', title: 'バックアップをダウンロード', kind: 'action', onclick: download })),
    section({ title: 'バックアップから復元', footer: 'ダウンロードしたファイルから、データを丸ごと復元します。現在のデータは置き換えられます。' },
      el('div', { class: 'cell' }, fileInput),
      cell({ title: '復元する', kind: 'destructive', onclick: restore })),
    status,
    me ? section({ title: 'アカウント', footer: 'こんだて — Cloudflare Workers + D1 の無料枠で動いています。' },
      cell({ title: 'ログイン中', value: me.email }),
      cell({ title: '今日の日付', sub: me.tz, value: me.today })) : '',
  );
})();
