import { api, el, clear, shell, sheet, showError, thumb, recipeImage, fmtDate, barButton, searchField, segmented, empty, notice, icon, folderIcon, colorPicker, tagLabel } from './core.js';
import { recipeView } from './recipe-view.js';

const { main } = shell({
  title: 'レシピ', tab: 'recipes', wide: 'split',
  actions: [barButton({ ico: 'plus', label: 'レシピを追加', href: '/recipe-edit' })],
});

// 「すべて / フォルダ」は端末ごとに覚える（初回はフォルダ）
const VIEW_KEY = 'kondate.recipes.view';
const savedView = () => { try { return localStorage.getItem(VIEW_KEY) === 'all' ? 'all' : 'folder'; } catch { return 'folder'; } };
const saveView = (v) => { try { localStorage.setItem(VIEW_KEY, v); } catch { /* 保存できなくても表示はできる */ } };

function readUrl() {
  const p = new URLSearchParams(location.search);
  const filtered = ['q', 'ingredient', 'tag', 'fav', 'review'].some((k) => p.get(k));
  return {
    // folder: 'fav'（お気に入り）/ 'untagged'（未分類）/ フォルダの id。空ならフォルダの一覧
    view: p.get('folder') ? 'folder' : p.get('view') || (filtered ? 'all' : savedView()),
    folder: p.get('folder') || '',
    q: p.get('q') || '',
    ingredient: p.get('ingredient') || '',
    tag: p.get('tag') || '',
    fav: p.get('fav') === '1',
    review: p.get('review') === '1',
    sort: p.get('sort') || 'recent',
    offset: 0,
  };
}
const state = readUrl();
/** all: すべて / grid: フォルダの一覧 / folder: フォルダの中 / search: フォルダ表示中の検索結果 */
const mode = () => (state.view === 'all' ? 'all' : state.folder ? 'folder' : state.q || state.ingredient ? 'search' : 'grid');

// 広い画面では、一覧の右に選んだレシピを並べる
const split = matchMedia('(min-width: 840px)');
let selected = Number(new URLSearchParams(location.search).get('id')) || null;
let shown = null; // 右側に表示中のレシピ
const pane = el('div', { class: 'pane', role: 'region', 'aria-label': '選んだレシピ' });

const qInput = el('input', { type: 'search', placeholder: '料理名・メモ', 'aria-label': '料理名・メモで検索', value: state.q, enterkeyhint: 'search' });
const ingInput = el('input', { type: 'search', placeholder: '材料名（例: 鶏もも）', 'aria-label': '材料名で検索', value: state.ingredient, enterkeyhint: 'search' });
const sortSel = el('select', { 'aria-label': '並び替え' },
  [['recent', '更新が新しい順'], ['last_cooked', '最近作った順'], ['least_recent', '久しぶり順'], ['count', 'よく作る順'], ['title', '名前順']]
    .map(([v, l]) => el('option', { value: v, selected: state.sort === v }, l)));
const favBtn = el('button', { class: 'chip', type: 'button', 'aria-pressed': String(state.fav) }, icon('starFill'), 'お気に入り');
const reviewBtn = el('button', { class: 'chip', type: 'button', 'aria-pressed': String(state.review) }, '要確認');
const tagBox = el('div', { style: { display: 'contents' } });
const list = el('div', { class: 'recipe-list group' });
const viewSeg = segmented([['all', 'すべて'], ['folder', 'フォルダ']], state.view, switchView, '表示の切り替え');
const chips = el('div', { class: 'chips scroll' }, favBtn, reviewBtn, tagBox);
const folderHead = el('div', { class: 'folder-head' });
const sortBar = el('div', { class: 'list-bar' }, sortSel);
const editBtn = el('button', { class: 'btn plain', type: 'button', onclick: () => { editing = !editing; renderGrid(); } });
const editBar = el('div', { class: 'list-bar' }, editBtn);
const grid = el('div', { class: 'folder-grid' });
const more = el('button', { class: 'btn large btn-block hidden', type: 'button' }, 'もっと見る');

let timer;
const debounced = () => { clearTimeout(timer); timer = setTimeout(() => reload(), 300); };
qInput.addEventListener('input', () => { state.q = qInput.value.trim(); debounced(); });
ingInput.addEventListener('input', () => { state.ingredient = ingInput.value.trim(); debounced(); });
sortSel.addEventListener('change', () => { state.sort = sortSel.value; reload(); });
favBtn.addEventListener('click', () => { state.fav = !state.fav; favBtn.setAttribute('aria-pressed', String(state.fav)); reload(); });
reviewBtn.addEventListener('click', () => { state.review = !state.review; reviewBtn.setAttribute('aria-pressed', String(state.review)); reload(); });
more.addEventListener('click', () => load(true));

const root = el('div', { class: 'split' },
  el('div', {},
    searchField(qInput), searchField(ingInput),
    el('div', { class: 'view-seg' }, viewSeg),
    chips, folderHead, sortBar, editBar, grid, list, more),
  pane);
clear(main).append(root);

let listOf = ''; // list に出しているのがどの表示・フォルダのものか
/** 表示の種類に合わせて、出す部品を切り替える */
function applyMode() {
  const m = mode();
  if (listOf !== `${m}:${state.folder}`) { // 前のフォルダの一覧を、読み込み中に残さない
    listOf = `${m}:${state.folder}`;
    clear(list).append(el('div', { class: 'loading' }, '読み込み中…'));
    more.classList.add('hidden');
  }
  root.classList.toggle('grid-mode', m === 'grid');
  chips.classList.toggle('hidden', m !== 'all');
  folderHead.classList.toggle('hidden', m !== 'folder' && m !== 'search');
  for (const n of [editBar, grid]) n.classList.toggle('hidden', m !== 'grid');
  for (const n of [sortBar, list]) n.classList.toggle('hidden', m === 'grid');
  if (m === 'grid') more.classList.add('hidden');
  else editing = false;
  renderFolderHead();
}

/** state の内容を入力欄やボタンに反映する */
function syncControls() {
  qInput.value = state.q;
  ingInput.value = state.ingredient;
  sortSel.value = state.sort;
  viewSeg.value = state.view;
  favBtn.setAttribute('aria-pressed', String(state.fav));
  reviewBtn.setAttribute('aria-pressed', String(state.review));
  for (const b of tagBox.children) b.setAttribute('aria-pressed', String(b.dataset.name === state.tag));
}

// ---------- フォルダ ----------
let folders = null; // GET /folders の結果
let stale = false; // 次の読み込みで件数を取り直す
let editing = false;

/** 先頭の「お気に入り」「未分類」はデータを持たない固定のフォルダ（色は変えられない） */
function folderCards() {
  return [
    { key: 'fav', name: 'お気に入り', color: '#e0a100', count: folders.favorite_count, fixed: true },
    { key: 'untagged', name: '未分類', color: '#9a9a9a', count: folders.untagged_count, fixed: true },
    ...folders.items.map((f) => ({ ...f, key: String(f.id) })),
  ];
}
const currentFolder = () => (folders ? folderCards().find((f) => f.key === state.folder) : null);

function renderGrid() {
  editBtn.textContent = editing ? '完了' : '編集';
  editBtn.setAttribute('aria-pressed', String(editing));
  editBtn.setAttribute('aria-label', editing ? 'フォルダの色の編集を完了' : 'フォルダの色を編集');
  clear(grid).append(...folderCards().map((f) => {
    const b = el('button', {
      type: 'button', class: 'folder-card', disabled: editing && f.fixed,
      'aria-label': editing && !f.fixed ? `${f.name}の色を変更` : null,
      onclick: () => (editing ? editColor(f, b) : openFolder(f.key)),
    },
    folderIcon(f.color),
    el('span', { class: 'grow' }, el('span', { class: 't' }, f.name), el('span', { class: 's' }, `${f.count}件`)),
    editing && !f.fixed ? icon('palette', 'edit-mark') : null);
    return b;
  }));
}

function renderFolderHead() {
  const m = mode();
  clear(folderHead);
  if (m !== 'folder' && m !== 'search') return;
  const f = m === 'folder' ? currentFolder() : null;
  folderHead.append(
    el('button', { type: 'button', class: 'btn plain back', onclick: backToGrid }, icon('back'), 'フォルダ'),
    el('div', { class: 'name' },
      f ? folderIcon(f.color) : m === 'search' ? icon('search') : null,
      el('h2', { tabindex: '-1' }, f ? f.name : m === 'search' ? '検索結果' : ''),
      f ? el('span', { class: 'muted' }, `${f.count}件`) : null));
}

async function loadFolders() { folders = await api('/folders'); }

function resetSelection(id = null) { selected = id; shown = null; clear(pane); }

function openFolder(key) {
  state.folder = key;
  resetSelection();
  // ブラウザの「戻る」でもフォルダの一覧に戻れるように履歴を足す
  history.pushState({ fromGrid: true }, '', urlOf());
  load();
  scrollTo(0, 0);
  folderHead.querySelector('h2').focus({ preventScroll: true });
}

function showGrid() {
  Object.assign(state, { view: 'folder', folder: '', q: '', ingredient: '' });
  clearTimeout(timer);
  resetSelection();
  syncControls();
  reload();
}

function backToGrid() {
  if (state.folder && history.state?.fromGrid) history.back();
  else showGrid();
}

function switchView(v) {
  saveView(v);
  if (v === 'folder') { showGrid(); return; }
  Object.assign(state, { view: 'all', folder: '' });
  resetSelection();
  reload();
}

addEventListener('popstate', () => {
  clearTimeout(timer);
  Object.assign(state, readUrl());
  resetSelection(Number(new URLSearchParams(location.search).get('id')) || null);
  syncControls();
  load();
});
// 別の画面からブラウザの「戻る」で復元されたときは、件数などを取り直す
addEventListener('pageshow', (e) => { if (e.persisted) { stale = true; load(); } });

function editColor(f, card) {
  let saving = Promise.resolve();
  const picker = colorPicker(f.color, (color) => {
    // 続けて選んでも、選んだ順に保存する
    saving = saving.then(async () => {
      try {
        await api(`/folders/${f.id}`, { method: 'PATCH', body: { color } });
        f.color = color;
        folders.items.find((x) => x.id === f.id).color = color;
        card.querySelector('.folder-ic').style.color = color;
      } catch (e) { picker.value = f.color; showError(e); }
    });
  });
  sheet(`「${f.name}」の色`, picker);
}

function markSelected() {
  for (const a of list.querySelectorAll('a.cell')) {
    if (split.matches && Number(a.dataset.id) === selected) a.setAttribute('aria-current', 'true');
    else a.removeAttribute('aria-current');
  }
}

function select(id) {
  selected = id;
  markSelected();
  if (!split.matches || shown === id) return;
  shown = id;
  const host = el('div', {}, el('div', { class: 'loading' }, '読み込み中…'));
  const title = el('h2', {}, '');
  const view = recipeView(host, id, {
    onLoad: (r) => { title.textContent = r.title; },
    onFavorite: (r) => {
      const row = list.querySelector(`a[data-id="${id}"]`);
      row?.querySelector('.inline-star')?.remove();
      if (r.is_favorite) row?.querySelector('.t').prepend(icon('starFill', 'inline-star'));
      if (state.folder === 'fav') loadFolders().then(renderFolderHead, showError);
    },
  });
  clear(pane).append(el('div', { class: 'pane-head' }, title, el('div', { class: 'bar-group' }, view.actions)), host);
  pane.scrollTop = 0;
  view.load();
}

/** 広い画面で何も選んでいなければ、先頭のレシピを出す */
function ensureSelected() {
  if (!split.matches || mode() === 'grid') return;
  const first = list.querySelector('a.cell');
  if (selected || first) select(selected || Number(first.dataset.id));
  else resetSelection();
}
split.addEventListener('change', () => { ensureSelected(); markSelected(); });

list.addEventListener('click', (e) => {
  const a = e.target.closest('a.cell');
  if (!a || !split.matches || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  select(Number(a.dataset.id));
  syncUrl();
});

function urlOf() {
  const p = new URLSearchParams({ view: state.view });
  if (state.folder) p.set('folder', state.folder);
  if (state.q) p.set('q', state.q);
  if (state.ingredient) p.set('ingredient', state.ingredient);
  if (state.view === 'all') {
    if (state.tag) p.set('tag', state.tag);
    if (state.fav) p.set('fav', '1');
    if (state.review) p.set('review', '1');
  }
  if (state.sort !== 'recent') p.set('sort', state.sort);
  if (split.matches && selected) p.set('id', String(selected));
  return `/recipes?${p}`;
}
function syncUrl() { history.replaceState(history.state, '', urlOf()); }

function card(r) {
  return el('a', { class: 'cell', href: `/recipe?id=${r.id}`, dataset: { id: r.id } },
    thumb(recipeImage(r)),
    el('span', { class: 'grow' },
      el('span', { class: 't' }, r.is_favorite ? icon('starFill', 'inline-star') : null, r.title),
      el('span', { class: 's' },
        [r.cook_minutes ? `${r.cook_minutes}分` : null,
          r.cook_count ? `作った回数 ${r.cook_count}` : '未調理',
          r.last_cooked_on ? `最終 ${fmtDate(r.last_cooked_on, { withDow: false })}` : null].filter(Boolean).join('・')),
      r.needs_review || r.tag_details.length ? el('span', { class: 'badges' },
        r.needs_review ? el('span', { class: 'badge warn' }, '要確認') : null,
        r.tag_details.slice(0, 4).map((t) => el('span', { class: 'badge' }, tagLabel(t)))) : null),
    icon('chevron', 'chev'));
}

async function loadTags() {
  try {
    const { items } = await api('/tags');
    clear(tagBox);
    for (const t of items) {
      const b = el('button', { class: 'chip', type: 'button', dataset: { name: t.name }, 'aria-pressed': String(state.tag === t.name) }, tagLabel(t));
      b.addEventListener('click', () => {
        state.tag = state.tag === t.name ? '' : t.name;
        syncControls();
        reload();
      });
      tagBox.append(b);
    }
  } catch (e) { showError(e); }
}

let seq = 0;
async function load(append = false) {
  const my = ++seq;
  const m = mode();
  if (!append) { state.offset = 0; applyMode(); }
  if (m === 'grid' || (m === 'folder' && !append && (!folders || stale))) {
    try {
      await loadFolders();
      stale = false;
      if (my !== seq) return;
    } catch (e) {
      if (my !== seq) return;
      if (m === 'folder' || folders) showError(e);
      else clear(grid).append(notice('err', e.message));
      return;
    }
    if (m === 'grid') { renderGrid(); return; }
  }
  if (m === 'folder') {
    if (!currentFolder()) { showGrid(); return; } // 復元などで無くなったフォルダ
    renderFolderHead();
  }
  const p = new URLSearchParams({ sort: state.sort, offset: String(state.offset), limit: '30' });
  if (state.q) p.set('q', state.q);
  if (state.ingredient) p.set('ingredient', state.ingredient);
  if (m === 'all') {
    if (state.tag) p.set('tag', state.tag);
    if (state.fav) p.set('fav', '1');
    if (state.review) p.set('review', '1');
  } else if (state.folder === 'fav') p.set('fav', '1');
  else if (state.folder === 'untagged') p.set('untagged', '1');
  else if (state.folder) p.set('tag', currentFolder().name);
  try {
    const data = await api(`/recipes?${p}`);
    if (my !== seq) return;
    if (!append) clear(list);
    data.items.forEach((r) => list.append(card(r)));
    state.offset += data.items.length;
    more.classList.toggle('hidden', !data.has_more);
    if (!append && data.items.length === 0) {
      list.append(empty('book', state.q || state.ingredient || (m === 'all' && (state.tag || state.fav || state.review))
        ? '条件に合うレシピがありません。'
        : m === 'folder' ? 'このフォルダにはまだレシピがありません。' : 'まだレシピがありません。右上の＋から登録しましょう。'));
    }
    ensureSelected();
    markSelected();
  } catch (e) { showError(e); }
}

function reload() { syncUrl(); load(false); }

loadTags();
load();
