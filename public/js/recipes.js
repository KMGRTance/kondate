import { api, el, clear, shell, showError, thumb, fmtDate } from './core.js';

const { main } = shell({
  title: 'レシピ', tab: 'recipes',
  actions: [el('a', { class: 'btn btn-primary btn-sm', href: '/recipe-edit' }, '＋ 追加')],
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

const qInput = el('input', { type: 'search', placeholder: '料理名・メモで検索', value: state.q, enterkeyhint: 'search' });
const ingInput = el('input', { type: 'search', placeholder: '材料名で検索（例: 鶏もも）', value: state.ingredient, enterkeyhint: 'search' });
const sortSel = el('select', { 'aria-label': '並び替え' },
  [['recent', '更新が新しい順'], ['last_cooked', '最近作った順'], ['least_recent', '久しぶり順'], ['count', 'よく作る順'], ['title', '名前順']]
    .map(([v, l]) => el('option', { value: v, selected: state.sort === v }, l)));
const favBtn = el('button', { class: `chip ${state.fav ? 'on' : ''}`, type: 'button' }, '★ お気に入り');
const reviewBtn = el('button', { class: `chip ${state.review ? 'on' : ''}`, type: 'button' }, '要確認');
const tagBox = el('div', { class: 'chips' });
const list = el('div', { class: 'recipe-list' });
const more = el('button', { class: 'btn-block hidden', type: 'button' }, 'もっと見る');

let timer;
const debounced = () => { clearTimeout(timer); timer = setTimeout(() => reload(), 300); };
qInput.addEventListener('input', () => { state.q = qInput.value.trim(); debounced(); });
ingInput.addEventListener('input', () => { state.ingredient = ingInput.value.trim(); debounced(); });
sortSel.addEventListener('change', () => { state.sort = sortSel.value; reload(); });
favBtn.addEventListener('click', () => { state.fav = !state.fav; favBtn.classList.toggle('on', state.fav); reload(); });
reviewBtn.addEventListener('click', () => { state.review = !state.review; reviewBtn.classList.toggle('on', state.review); reload(); });
more.addEventListener('click', () => load(true));

clear(main).append(
  el('div', { class: 'stack' },
    qInput, ingInput,
    el('div', { class: 'row' }, favBtn, reviewBtn, el('div', { class: 'grow' }), el('div', { style: { width: '160px' } }, sortSel)),
    tagBox),
  el('div', { style: { height: '12px' } }),
  list, el('div', { style: { height: '10px' } }), more,
);

function syncUrl() {
  const p = new URLSearchParams();
  if (state.q) p.set('q', state.q);
  if (state.ingredient) p.set('ingredient', state.ingredient);
  if (state.tag) p.set('tag', state.tag);
  if (state.fav) p.set('fav', '1');
  if (state.review) p.set('review', '1');
  if (state.sort !== 'recent') p.set('sort', state.sort);
  history.replaceState(null, '', `/recipes${p.toString() ? `?${p}` : ''}`);
}

function card(r) {
  return el('a', { class: 'card recipe-item', href: `/recipe?id=${r.id}` },
    thumb(r.image_url),
    el('div', { class: 'grow' },
      el('div', { class: 'title' }, r.is_favorite ? el('span', { class: 'fav' }, '★ ') : null, r.title),
      el('div', { class: 'muted small' },
        [r.cook_minutes ? `⏱ ${r.cook_minutes}分` : null,
          r.cook_count ? `作った回数 ${r.cook_count}` : '未調理',
          r.last_cooked_on ? `最終 ${fmtDate(r.last_cooked_on, { withDow: false })}` : null].filter(Boolean).join(' · ')),
      el('div', { class: 'chips', style: { marginTop: '4px' } },
        r.needs_review ? el('span', { class: 'badge warn' }, '要確認') : null,
        r.tags.slice(0, 4).map((t) => el('span', { class: 'badge' }, t)))));
}

async function loadTags() {
  try {
    const { items } = await api('/tags');
    clear(tagBox);
    for (const t of items) {
      const b = el('button', { class: `chip ${state.tag === t.name ? 'on' : ''}`, type: 'button' }, `${t.name}`);
      b.addEventListener('click', () => {
        state.tag = state.tag === t.name ? '' : t.name;
        [...tagBox.children].forEach((c) => c.classList.toggle('on', c === b && !!state.tag));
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
      list.append(el('div', { class: 'empty' }, state.q || state.ingredient || state.tag || state.fav || state.review
        ? '条件に合うレシピがありません。'
        : 'まだレシピがありません。右上の「＋ 追加」から登録しましょう。'));
    }
  } catch (e) { showError(e); }
}

function reload() { syncUrl(); load(false); }

loadTags();
load();
