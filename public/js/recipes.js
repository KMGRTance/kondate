import { api, el, clear, shell, showError, thumb, fmtDate, barButton, searchField, empty, icon } from './core.js';
import { recipeView } from './recipe-view.js';

const { main } = shell({
  title: 'レシピ', tab: 'recipes', wide: 'split',
  actions: [barButton({ ico: 'plus', label: 'レシピを追加', href: '/recipe-edit' })],
});

const params = new URLSearchParams(location.search);
const state = {
  q: params.get('q') || '',
  ingredient: params.get('ingredient') || '',
  tag: params.get('tag') || '',
  fav: params.get('fav') === '1',
  review: params.get('review') === '1',
  sort: params.get('sort') || 'recent',
  offset: 0,
};

// 広い画面では、一覧の右に選んだレシピを並べる
const split = matchMedia('(min-width: 840px)');
let selected = Number(params.get('id')) || null;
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
const more = el('button', { class: 'btn large btn-block hidden', type: 'button' }, 'もっと見る');

let timer;
const debounced = () => { clearTimeout(timer); timer = setTimeout(() => reload(), 300); };
qInput.addEventListener('input', () => { state.q = qInput.value.trim(); debounced(); });
ingInput.addEventListener('input', () => { state.ingredient = ingInput.value.trim(); debounced(); });
sortSel.addEventListener('change', () => { state.sort = sortSel.value; reload(); });
favBtn.addEventListener('click', () => { state.fav = !state.fav; favBtn.setAttribute('aria-pressed', String(state.fav)); reload(); });
reviewBtn.addEventListener('click', () => { state.review = !state.review; reviewBtn.setAttribute('aria-pressed', String(state.review)); reload(); });
more.addEventListener('click', () => load(true));

clear(main).append(el('div', { class: 'split' },
  el('div', {},
    searchField(qInput), searchField(ingInput),
    el('div', { class: 'chips scroll', style: { marginTop: '8px' } }, favBtn, reviewBtn, tagBox),
    el('div', { class: 'list-bar' }, sortSel),
    list, more),
  pane));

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
    },
  });
  clear(pane).append(el('div', { class: 'pane-head' }, title, el('div', { class: 'bar-group' }, view.actions)), host);
  pane.scrollTop = 0;
  view.load();
}

/** 広い画面で何も選んでいなければ、先頭のレシピを出す */
function ensureSelected() {
  if (!split.matches) return;
  const first = list.querySelector('a.cell');
  if (selected || first) select(selected || Number(first.dataset.id));
  else clear(pane);
}
split.addEventListener('change', () => { ensureSelected(); markSelected(); });

list.addEventListener('click', (e) => {
  const a = e.target.closest('a.cell');
  if (!a || !split.matches || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  select(Number(a.dataset.id));
  syncUrl();
});

function syncUrl() {
  const p = new URLSearchParams();
  if (state.q) p.set('q', state.q);
  if (state.ingredient) p.set('ingredient', state.ingredient);
  if (state.tag) p.set('tag', state.tag);
  if (state.fav) p.set('fav', '1');
  if (state.review) p.set('review', '1');
  if (state.sort !== 'recent') p.set('sort', state.sort);
  if (split.matches && selected) p.set('id', String(selected));
  history.replaceState(null, '', `/recipes${p.toString() ? `?${p}` : ''}`);
}

function card(r) {
  return el('a', { class: 'cell', href: `/recipe?id=${r.id}`, dataset: { id: r.id } },
    thumb(r.image_url),
    el('span', { class: 'grow' },
      el('span', { class: 't' }, r.is_favorite ? icon('starFill', 'inline-star') : null, r.title),
      el('span', { class: 's' },
        [r.cook_minutes ? `${r.cook_minutes}分` : null,
          r.cook_count ? `作った回数 ${r.cook_count}` : '未調理',
          r.last_cooked_on ? `最終 ${fmtDate(r.last_cooked_on, { withDow: false })}` : null].filter(Boolean).join('・')),
      r.needs_review || r.tags.length ? el('span', { class: 'badges' },
        r.needs_review ? el('span', { class: 'badge warn' }, '要確認') : null,
        r.tags.slice(0, 4).map((t) => el('span', { class: 'badge' }, t))) : null),
    icon('chevron', 'chev'));
}

async function loadTags() {
  try {
    const { items } = await api('/tags');
    clear(tagBox);
    for (const t of items) {
      const b = el('button', { class: 'chip', type: 'button', 'aria-pressed': String(state.tag === t.name) }, `${t.name}`);
      b.addEventListener('click', () => {
        state.tag = state.tag === t.name ? '' : t.name;
        [...tagBox.children].forEach((c) => c.setAttribute('aria-pressed', String(c === b && !!state.tag)));
        reload();
      });
      tagBox.append(b);
    }
  } catch (e) { showError(e); }
}

let seq = 0;
async function load(append = false) {
  const my = ++seq;
  if (!append) state.offset = 0;
  const p = new URLSearchParams({ sort: state.sort, offset: String(state.offset), limit: '30' });
  if (state.q) p.set('q', state.q);
  if (state.ingredient) p.set('ingredient', state.ingredient);
  if (state.tag) p.set('tag', state.tag);
  if (state.fav) p.set('fav', '1');
  if (state.review) p.set('review', '1');
  try {
    const data = await api(`/recipes?${p}`);
    if (my !== seq) return;
    if (!append) clear(list);
    data.items.forEach((r) => list.append(card(r)));
    state.offset += data.items.length;
    more.classList.toggle('hidden', !data.has_more);
    if (!append && data.items.length === 0) {
      list.append(empty('book', state.q || state.ingredient || state.tag || state.fav || state.review
        ? '条件に合うレシピがありません。'
        : 'まだレシピがありません。右上の＋から登録しましょう。'));
    }
    ensureSelected();
    markSelected();
  } catch (e) { showError(e); }
}

function reload() { syncUrl(); load(false); }

loadTags();
load();
