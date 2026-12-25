import { api, el, clear, shell, showError, toast, confirmSheet, qs, safeUrl, CATEGORIES } from './core.js';

const id = Number(qs('id')) || null;
const { main, setTitle } = shell({ title: id ? 'レシピを編集' : 'レシピを追加', tab: 'recipes', back: id ? `/recipe?id=${id}` : '/recipes' });

let dirty = false;
let origin = 'manual';
let originalUrl = null;
let baseTags = [];
window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

// ---------- フォーム要素 ----------
const f = {
  title: el('input', { type: 'text', maxlength: 200, required: true, placeholder: '例: 肉じゃが' }),
  source_url: el('input', { type: 'url', placeholder: 'https://…（出典URL）', inputmode: 'url' }),
  image_url: el('input', { type: 'url', placeholder: 'https://…（画像URL）', inputmode: 'url' }),
  servings: el('input', { type: 'number', min: 1, max: 50, value: 2, inputmode: 'numeric' }),
  cook_minutes: el('input', { type: 'number', min: 0, max: 1440, inputmode: 'numeric', placeholder: '分' }),
  tags: el('input', { type: 'text', placeholder: '主菜, 時短（カンマ区切り）' }),
  memo: el('textarea', { placeholder: 'コツ・アレンジなど' }),
  is_favorite: el('input', { type: 'checkbox' }),
  needs_review: el('input', { type: 'checkbox' }),
};
const imgPreview = el('div');
const tagSuggest = el('div', { class: 'chips' });
const ingBox = el('div');
const stepBox = el('div');
const importNotice = el('div');

f.image_url.addEventListener('input', renderImagePreview);
main.addEventListener('input', () => { dirty = true; });

function renderImagePreview() {
  const u = safeUrl(f.image_url.value.trim());
  clear(imgPreview);
  if (u) imgPreview.append(el('img', { src: u, alt: '', class: 'hero', style: { maxHeight: '160px', marginTop: '6px' }, referrerpolicy: 'no-referrer', onerror: (e) => e.currentTarget.remove() }));
}

// ---------- 材料の行 ----------
function ingRow(ing = {}) {
  const group = el('input', { type: 'text', value: ing.group_label || '', placeholder: 'A/B', 'aria-label': 'グループ（A・Bなど）', maxlength: 20 });
  const name = el('input', { type: 'text', value: ing.name || ing.display_name || '', placeholder: '材料名', 'aria-label': '材料名', maxlength: 100 });
  const amount = el('input', { type: 'text', value: ing.amount_text || '', placeholder: '分量', 'aria-label': '分量', maxlength: 50 });
  const note = el('input', { type: 'text', value: ing.note || '', placeholder: '備考（みじん切り等）', 'aria-label': '備考', maxlength: 100 });
  const cat = el('select', { 'aria-label': 'カテゴリ' },
    el('option', { value: '' }, 'カテゴリ自動'),
    CATEGORIES.map((c) => el('option', { value: c, selected: ing.category === c }, c)));
  const row = el('div', { class: 'ing-row' },
    group, name, amount,
    el('button', { type: 'button', class: 'btn-ghost btn-icon', 'aria-label': 'この材料を削除', onclick: () => { row.remove(); dirty = true; } }, '✕'),
    el('div', { class: 'sub' }, note, cat));
  row._get = () => ({
    group_label: group.value.trim(), name: name.value.trim(), amount_text: amount.value.trim(),
    note: note.value.trim(), category: cat.value || undefined, raw_text: ing.raw_text || undefined,
  });
  // 最初に選ばれていたカテゴリ（マスタの値）と同じなら送らない＝マスタを書き換えない
  row._initialCategory = ing.category || '';
  return row;
}

function setIngredients(list, { append = false } = {}) {
  if (!append) clear(ingBox);
  list.forEach((i) => ingBox.append(ingRow(i)));
  if (!ingBox.children.length) ingBox.append(ingRow());
}

// ---------- 手順の行 ----------
function renumber() { [...stepBox.children].forEach((r, i) => { r.querySelector('.num').textContent = String(i + 1); }); }
function stepRow(text = '') {
  const ta = el('textarea', { placeholder: '手順', 'aria-label': '手順' });
  ta.value = text;
  const row = el('div', { class: 'step-row' },
    el('div', { class: 'num' }), ta,
    el('button', { type: 'button', class: 'btn-ghost btn-icon', 'aria-label': 'この手順を削除', onclick: () => { row.remove(); renumber(); dirty = true; } }, '✕'));
  row._get = () => ta.value.trim();
  return row;
}
function setSteps(list) {
  clear(stepBox);
  list.forEach((s) => stepBox.append(stepRow(s)));
  if (!stepBox.children.length) stepBox.append(stepRow());
  renumber();
}

// ---------- 取り込み ----------
function showNotice(kind, title, lines = []) {
  clear(importNotice).append(el('div', { class: `notice ${kind}` },
    el('div', { style: { fontWeight: 600 } }, title),
    lines.length ? el('ul', {}, lines.map((l) => el('li', {}, l))) : null));
}

function fillFromDraft(d) {
  f.title.value = d.title || f.title.value;
  f.source_url.value = d.source_url || '';
  f.image_url.value = d.image_url || '';
  if (d.servings) f.servings.value = d.servings;
  if (d.cook_minutes) f.cook_minutes.value = d.cook_minutes;
  // サイトのタグは候補として出すだけ（勝手に付けない）
  if (d.tags?.length) tagSuggestions([...d.tags, ...baseTags].filter((v, i, a) => a.indexOf(v) === i));
  setIngredients(d.ingredients || []);
  setSteps(d.steps || []);
  renderImagePreview();
  origin = 'url';
  dirty = true;
}

const urlInput = el('input', { type: 'url', placeholder: 'レシピページのURLを貼り付け', inputmode: 'url', enterkeyhint: 'go' });
const urlBtn = el('button', { type: 'button', class: 'btn-primary' }, '取り込む');
async function doImport() {
  const url = urlInput.value.trim();
  if (!url) { urlInput.focus(); return; }
  urlBtn.disabled = true; urlBtn.textContent = '取得中…';
  try {
    const d = await api('/import/url', { method: 'POST', body: { url } });
    fillFromDraft(d);
    showNotice(d.warnings.length ? '' : 'ok',
      d.warnings.length ? '取り込みました（要確認の点があります）' : '取り込みました。内容を確認して「保存」してください。',
      d.warnings);
    await checkDuplicates(true);
  } catch (e) {
    showNotice('err', e.message, ['下の「材料テキストを貼り付けて解析」か、手入力で登録できます。出典URLは下の欄に入れておけば保持されます。']);
    if (!f.source_url.value) f.source_url.value = url;
  } finally {
    urlBtn.disabled = false; urlBtn.textContent = '取り込む';
  }
}
urlBtn.addEventListener('click', doImport);
urlInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doImport(); } });

const pasteArea = el('textarea', { placeholder: '例:\n玉ねぎ 1個\n豚バラ肉 200g\n【A】\nしょうゆ 大さじ2\nみりん 大さじ1と1/2' });
async function doParse(append) {
  if (!pasteArea.value.trim()) { pasteArea.focus(); return; }
  try {
    const { ingredients } = await api('/import/text', { method: 'POST', body: { text: pasteArea.value } });
    const hasExisting = [...ingBox.children].some((r) => r._get().name);
    setIngredients(ingredients, { append: append && hasExisting });
    if (origin === 'manual' && !id) origin = 'text';
    dirty = true;
    toast(`${ingredients.length}件の材料を${append && hasExisting ? '追加' : '入れ'}ました。分量を確認してください。`);
  } catch (e) { showError(e); }
}

// ---------- 重複チェック ----------
async function checkDuplicates(silent = false) {
  const url = f.source_url.value.trim();
  const title = f.title.value.trim();
  const urlChanged = url && url !== originalUrl;
  if (!urlChanged && (id || !title)) return [];
  const p = new URLSearchParams();
  if (urlChanged) p.set('url', url);
  if (!id && title) p.set('title', title);
  if (id) p.set('exclude', String(id));
  try {
    const { items } = await api(`/recipes/duplicates?${p}`);
    if (items.length && silent) {
      showNotice('', '同じレシピが既にあるかもしれません', items.map((d) => `${d.title}（${d.reason === 'url' ? '同じ出典URL' : '同じタイトル'}）`));
    }
    return items;
  } catch { return []; }
}

// ---------- 保存 ----------
function collect() {
  return {
    title: f.title.value.trim(),
    source_url: f.source_url.value.trim() || null,
    image_url: f.image_url.value.trim() || null,
    servings: Number(f.servings.value) || 2,
    cook_minutes: f.cook_minutes.value === '' ? null : Number(f.cook_minutes.value),
    memo: f.memo.value,
    is_favorite: f.is_favorite.checked,
    needs_review: f.needs_review.checked,
    origin,
    tags: f.tags.value.split(/[,、，]/).map((t) => t.trim()).filter(Boolean),
    ingredients: [...ingBox.children].map((r) => {
      const v = r._get();
      if (v.category === r._initialCategory) delete v.category;
      return v;
    }).filter((i) => i.name),
    steps: [...stepBox.children].map((r) => r._get()).filter(Boolean),
  };
}

const saveBtn = el('button', { type: 'button', class: 'btn-primary btn-block' }, '保存');
saveBtn.addEventListener('click', async () => {
  const data = collect();
  if (!data.title) { toast('タイトルを入力してください。', { error: true }); f.title.focus(); return; }
  const dups = await checkDuplicates();
  if (dups.length) {
    const ok = await confirmSheet('重複の可能性があります',
      el('div', {}, el('p', {}, '次のレシピが既に登録されています。このまま別のレシピとして保存しますか？'),
        el('ul', {}, dups.map((d) => el('li', {}, el('a', { href: `/recipe?id=${d.id}`, target: '_blank' }, d.title), `（${d.reason === 'url' ? '同じ出典URL' : '同じタイトル'}）`)))),
      '保存する');
    if (!ok) return;
  }
  saveBtn.disabled = true;
  try {
    const res = id
      ? await api(`/recipes/${id}`, { method: 'PUT', body: data })
      : await api('/recipes', { method: 'POST', body: data });
    dirty = false;
    location.href = `/recipe?id=${res.id}`;
  } catch (e) {
    showError(e);
    saveBtn.disabled = false;
  }
});

// ---------- 画面 ----------
function tagSuggestions(tags) {
  clear(tagSuggest);
  tags.slice(0, 20).forEach((t) => tagSuggest.append(el('button', {
    type: 'button', class: 'chip', onclick: () => {
      const cur = f.tags.value.split(/[,、，]/).map((x) => x.trim()).filter(Boolean);
      if (!cur.includes(t)) { cur.push(t); f.tags.value = cur.join(', '); dirty = true; }
    },
  }, `＋${t}`)));
}

function render() {
  clear(main).append(el('div', { class: 'stack' },
    !id ? el('section', { class: 'card stack' },
      el('h2', {}, '🔗 URLから取り込む'),
      el('div', { class: 'row nowrap' }, el('div', { class: 'grow' }, urlInput), urlBtn),
      el('div', { class: 'muted small' }, '取り込んだ内容はすぐには保存されません。確認・修正してから保存します。')) : null,
    importNotice,
    el('details', { class: 'box' },
      el('summary', {}, '📋 材料テキストを貼り付けて解析'),
      el('div', { class: 'stack', style: { marginTop: '8px' } },
        el('div', { class: 'muted small' }, '1行に1材料。「材料名 分量」の形で書かれていれば、材料名・分量・単位に分けます。【A】などの見出しはグループになります。'),
        pasteArea,
        el('div', { class: 'row' },
          el('button', { type: 'button', class: 'grow', onclick: () => doParse(false) }, '材料を置き換え'),
          el('button', { type: 'button', class: 'grow', onclick: () => doParse(true) }, '材料に追加')))),
    el('section', { class: 'card stack' },
      el('label', { class: 'field' }, el('span', {}, 'タイトル（必須）'), f.title),
      el('div', { class: 'row nowrap' },
        el('label', { class: 'field grow' }, el('span', {}, '基準の人数'), f.servings),
        el('label', { class: 'field grow' }, el('span', {}, '調理時間（分）'), f.cook_minutes)),
      el('label', { class: 'field' }, el('span', {}, '出典URL'), f.source_url),
      el('label', { class: 'field' }, el('span', {}, '画像URL（出典サイトの画像を参照するだけで、保存はしません）'), f.image_url),
      imgPreview,
      el('label', { class: 'field' }, el('span', {}, 'タグ'), f.tags),
      tagSuggest,
      el('label', { class: 'row' }, f.is_favorite, '★ お気に入り'),
      el('label', { class: 'row' }, f.needs_review, '要確認（読み取り誤りがあるかもしれない）')),
    el('section', { class: 'card' },
      el('div', { class: 'row', style: { marginBottom: '4px' } },
        el('h2', { class: 'grow' }, '材料'),
        el('span', { class: 'muted small' }, 'グループ / 材料名 / 分量')),
      ingBox,
      el('button', { type: 'button', class: 'btn-block', style: { marginTop: '8px' }, onclick: () => { ingBox.append(ingRow()); ingBox.lastChild.querySelector('input:nth-child(2)').focus(); } }, '＋ 材料を追加'),
      el('div', { class: 'muted small', style: { marginTop: '6px' } }, '分量は「1/2個」「大さじ1と1/2」「2〜3本」「1個（約200g）」「適量」などそのまま書けます。')),
    el('section', { class: 'card' },
      el('h2', { style: { marginBottom: '4px' } }, '作り方'),
      stepBox,
      el('button', { type: 'button', class: 'btn-block', style: { marginTop: '8px' }, onclick: () => { stepBox.append(stepRow()); renumber(); stepBox.lastChild.querySelector('textarea').focus(); } }, '＋ 手順を追加')),
    el('section', { class: 'card' }, el('label', { class: 'field' }, el('span', {}, 'メモ'), f.memo)),
    saveBtn,
  ));
}

(async () => {
  try {
    const [tags, recipe] = await Promise.all([
      api('/tags').catch(() => ({ items: [] })),
      id ? api(`/recipes/${id}`) : null,
    ]);
    render();
    baseTags = tags.items.map((t) => t.name).concat(['主菜', '副菜', '汁物', '作り置き', '時短']).filter((v, i, a) => a.indexOf(v) === i);
    tagSuggestions(baseTags);
    if (recipe) {
      setTitle(`編集: ${recipe.title}`);
      f.title.value = recipe.title;
      f.source_url.value = recipe.source_url || '';
      f.image_url.value = recipe.image_url || '';
      f.servings.value = recipe.servings;
      f.cook_minutes.value = recipe.cook_minutes ?? '';
      f.tags.value = recipe.tags.join(', ');
      f.memo.value = recipe.memo || '';
      f.is_favorite.checked = !!recipe.is_favorite;
      f.needs_review.checked = !!recipe.needs_review;
      origin = recipe.origin || 'manual';
      originalUrl = recipe.source_url || null;
      setIngredients(recipe.ingredients);
      setSteps(recipe.steps);
      renderImagePreview();
    } else {
      setIngredients([]);
      setSteps([]);
      const preset = qs('url');
      if (preset) { urlInput.value = preset; doImport(); }
    }
    dirty = false;
  } catch (e) {
    clear(main).append(el('div', { class: 'notice err' }, e.message));
  }
})();
