import { api, el, clear, shell, showError, toast, sheet, confirmSheet, section, field, stepper, switchInput, switchCell, barButton, notice, icon, qs, safeUrl, recipeImage, folderIcon, colorPicker, nameKey, CATEGORIES, DEFAULT_FOLDER_COLOR } from './core.js';
import { compressImage } from './image.js';

let id = Number(qs('id')) || null; // 新規登録では、保存できた時点で決まる
const saveBtn = barButton({ label: '保存', prominent: true, onclick: save });
const { main } = shell({ title: id ? 'レシピを編集' : 'レシピを追加', tab: 'recipes', back: id ? `/recipe?id=${id}` : '/recipes', actions: [saveBtn] });

let dirty = false;
let origin = 'manual';
let originalUrl = null;
let baseTags = [];
let folders = []; // 登録済みフォルダ（並び順どおり）
const chosenFolders = new Set(); // このレシピに付けるフォルダ名
let importedFolders = new Set(); // 取り込んだページのタグと名前が一致したフォルダ（候補）
window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

// ---------- フォーム要素 ----------
const f = {
  title: el('input', { type: 'text', maxlength: 200, required: true, placeholder: '例: 肉じゃが' }),
  source_url: el('input', { type: 'url', placeholder: 'https://…', inputmode: 'url' }),
  image_url: el('input', { type: 'url', placeholder: 'https://…', inputmode: 'url' }),
  servings: stepper(2, { name: '基準の人数' }),
  cook_minutes: el('input', { type: 'number', min: 0, max: 1440, inputmode: 'numeric', placeholder: '例: 30' }),
  tags: el('input', { type: 'text', placeholder: '主菜, 時短' }),
  memo: el('textarea', { placeholder: 'コツ・アレンジなど', 'aria-label': 'メモ' }),
  is_favorite: switchInput(),
  needs_review: switchInput(),
};
const imgPreview = el('div');
const imageFile = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', 'aria-label': '画像ファイル' });
const imageRemove = el('button', { type: 'button', class: 'cell destructive center hidden', onclick: removeImage });
let savedImage = null; // 登録済みのアップロード画像の URL
let newImage; // 保存時に送る画像: { base64, url } = 登録・差し替え / null = 削除 / undefined = 変更しない
const tagSuggest = el('div', { class: 'chips' });
const folderBox = el('div', { class: 'chips', role: 'group', 'aria-label': 'フォルダ' });
const ingBox = el('div', { style: { display: 'contents' } });
const stepBox = el('div', { style: { display: 'contents' } });
const importNotice = el('div');

f.image_url.addEventListener('input', renderImagePreview);
main.addEventListener('input', () => { dirty = true; });

/** いま保存したら使われるアップロード画像の URL */
const uploadedUrl = () => (newImage === undefined ? savedImage : newImage?.url ?? null);

let compressing = 0; // 縮小中の枚数
/** 画像を選んだら縮小して onpick({ base64, url }) に渡す */
function onImagePick(input, onpick) {
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    compressing++;
    saveBtn.disabled = true; // 縮小が終わる前に保存されると、画像が抜けるため
    input.disabled = true;
    try {
      onpick(await compressImage(file));
      dirty = true;
    } catch (e) { showError(e); } finally {
      input.value = ''; // 同じファイルをもう一度選べるようにする
      input.disabled = false;
      compressing--;
      saveBtn.disabled = compressing > 0;
    }
  });
}
onImagePick(imageFile, setNewImage);

function setNewImage(v) {
  if (newImage) URL.revokeObjectURL(newImage.url);
  newImage = v;
  renderImagePreview();
}

/** アップロード画像があればそれを、無ければ画像URLを外す */
function removeImage() {
  if (uploadedUrl()) setNewImage(savedImage ? null : undefined);
  else { f.image_url.value = ''; renderImagePreview(); }
  dirty = true;
}

function renderImagePreview() {
  const uploaded = uploadedUrl();
  const u = uploaded || safeUrl(f.image_url.value.trim());
  imageRemove.textContent = uploaded ? 'アップロードした画像を削除' : '画像URLを消して画像なしにする';
  imageRemove.classList.toggle('hidden', !u);
  clear(imgPreview);
  if (u) imgPreview.append(el('img', { src: u, alt: '', class: 'hero', style: { maxHeight: '180px', margin: '12px 0 0' }, referrerpolicy: 'no-referrer', onerror: (e) => e.currentTarget.remove() }));
}

// ---------- 材料の行 ----------
function ingRow(ing = {}) {
  const group = el('input', { class: 'boxed', type: 'text', value: ing.group_label || '', placeholder: 'A/B', 'aria-label': 'グループ（A・Bなど）', maxlength: 20 });
  const name = el('input', { class: 'boxed', type: 'text', value: ing.name || ing.display_name || '', placeholder: '材料名', 'aria-label': '材料名', maxlength: 100 });
  const amount = el('input', { class: 'boxed', type: 'text', value: ing.amount_text || '', placeholder: '分量', 'aria-label': '分量', maxlength: 50 });
  const note = el('input', { class: 'boxed', type: 'text', value: ing.note || '', placeholder: '備考', 'aria-label': '備考', maxlength: 100 });
  const cat = el('select', { class: 'boxed', 'aria-label': 'カテゴリ' },
    el('option', { value: '' }, 'カテゴリ自動'),
    CATEGORIES.map((c) => el('option', { value: c, selected: ing.category === c }, c)));
  const row = el('div', { class: 'cell edit-ing' },
    el('button', { type: 'button', class: 'icon-btn remove', 'aria-label': 'この材料を削除', onclick: () => { row.remove(); dirty = true; } }, icon('minusFill')),
    name, amount,
    el('div', { class: 'sub' }, group, note, cat));
  row._name = name;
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
function renumber() {
  const rows = [...stepBox.children];
  rows.forEach((r, i) => {
    r.querySelector('.num').textContent = String(i + 1);
    r._up.disabled = i === 0;
    r._down.disabled = i === rows.length - 1;
  });
}
/** step: { id, text, image_url }（登録済みの手順）か、文章だけの { text } */
function stepRow({ id: stepId = null, text = '', image_url: saved = null } = {}) {
  const ta = el('textarea', { class: 'boxed', placeholder: '手順', 'aria-label': '手順' });
  ta.value = text;
  // 画像は行そのものに持たせるので、並び替えても手順と一緒に動く
  let picked; // 保存時に送る画像。意味は newImage と同じ
  const file = el('input', { type: 'file', class: 'hidden', accept: 'image/jpeg,image/png,image/webp', 'aria-label': '手順の画像ファイル' });
  const preview = el('div');
  const pickBtn = el('button', { type: 'button', class: 'btn plain', onclick: () => file.click() });
  const clearBtn = el('button', { type: 'button', class: 'btn plain destructive', onclick: () => { setPicked(saved ? null : undefined); dirty = true; } }, '画像を削除');
  const url = () => (picked === undefined ? saved : picked?.url ?? null);
  function setPicked(v) {
    if (picked) URL.revokeObjectURL(picked.url);
    picked = v;
    renderImage();
  }
  function renderImage() {
    const u = url();
    clear(preview);
    if (u) preview.append(el('img', { class: 'step-img', src: u, alt: '手順の画像' }));
    pickBtn.textContent = u ? '画像を変更' : '画像を追加';
    clearBtn.classList.toggle('hidden', !u);
  }
  onImagePick(file, setPicked);
  const move = (d) => {
    if (d < 0) row.previousElementSibling?.before(row);
    else row.nextElementSibling?.after(row);
    renumber();
    dirty = true;
    const btn = d < 0 ? row._up : row._down;
    (btn.disabled ? (d < 0 ? row._down : row._up) : btn).focus(); // 続けて動かせるように、押したボタンに戻す
  };
  const up = el('button', { type: 'button', class: 'icon-btn', 'aria-label': 'この手順を上へ', onclick: () => move(-1) }, icon('up'));
  const down = el('button', { type: 'button', class: 'icon-btn', 'aria-label': 'この手順を下へ', onclick: () => move(1) }, icon('down'));
  const row = el('div', { class: 'cell edit-step' },
    el('button', { type: 'button', class: 'icon-btn remove', 'aria-label': 'この手順を削除', onclick: () => { row.remove(); renumber(); dirty = true; } }, icon('minusFill')),
    el('span', { class: 'num' }),
    el('div', { class: 'body' }, ta, preview,
      el('div', { class: 'tools' }, pickBtn, clearBtn, file, el('span', { class: 'end' }, up, down))));
  Object.assign(row, {
    _up: up,
    _down: down,
    _text: ta,
    _get: () => ({ id: stepId, text: ta.value.trim() }),
    _hasImage: () => !!url(),
    _setId: (v) => { stepId = v; },
    _imageChanged: () => picked !== undefined,
    _sendImage: async () => {
      await api(`/recipes/${id}/steps/${stepId}/image`, { method: 'PUT', body: { image: picked ? picked.base64 : null } });
      saved = picked ? picked.url : null; // 途中で失敗して保存し直すとき、送り終えた画像は送らない
      picked = undefined;
    },
  });
  renderImage();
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
  clear(importNotice).append(notice(kind,
    el('strong', {}, title),
    lines.length ? el('ul', {}, lines.map((l) => el('li', {}, l))) : null));
}

function fillFromDraft(d) {
  f.title.value = d.title || f.title.value;
  f.source_url.value = d.source_url || '';
  f.image_url.value = d.image_url || '';
  if (d.servings) f.servings.value = d.servings;
  if (d.cook_minutes) f.cook_minutes.value = d.cook_minutes;
  // サイトのタグは候補として出すだけ（勝手に付けない）。フォルダと同じ名前ならフォルダ側の候補にする
  const found = d.tags || [];
  importedFolders = new Set(folders.filter((x) => found.some((t) => nameKey(t) === nameKey(x.name))).map((x) => x.name));
  renderFolders();
  tagSuggestions([...found, ...baseTags].filter((v, i, a) => a.indexOf(v) === i && !isFolder(v)));
  setIngredients(d.ingredients || []);
  setSteps((d.steps || []).map((text) => ({ text })));
  renderImagePreview();
  origin = 'url';
  dirty = true;
}

const urlInput = el('input', { type: 'url', placeholder: 'レシピページのURLを貼り付け', 'aria-label': 'レシピページのURL', inputmode: 'url', enterkeyhint: 'go' });
const urlBtn = el('button', { type: 'button', class: 'cell action center' }, '取り込む');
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
    showNotice('err', e.message, ['下の「材料をテキストから入力」か、手入力で登録できます。出典URLは下の欄に入れておけば保持されます。']);
    if (!f.source_url.value) f.source_url.value = url;
  } finally {
    urlBtn.disabled = false; urlBtn.textContent = '取り込む';
  }
}
urlBtn.addEventListener('click', doImport);
urlInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doImport(); } });

const pasteArea = el('textarea', { 'aria-label': '材料テキスト', style: { minHeight: '150px' }, placeholder: '例:\n玉ねぎ 1個\n豚バラ肉 200g\n【A】\nしょうゆ 大さじ2\nみりん 大さじ1と1/2' });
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
    uploaded_image: newImage ? newImage.base64 : newImage, // undefined は送られず、サーバー側は変更しない
    servings: f.servings.value,
    cook_minutes: f.cook_minutes.value === '' ? null : Number(f.cook_minutes.value),
    memo: f.memo.value,
    is_favorite: f.is_favorite.checked,
    needs_review: f.needs_review.checked,
    origin,
    tags: [...chosenFolders, ...f.tags.value.split(/[,、，]/).map((t) => t.trim()).filter(Boolean)],
    ingredients: [...ingBox.children].map((r) => {
      const v = r._get();
      if (v.category === r._initialCategory) delete v.category;
      return v;
    }).filter((i) => i.name),
    steps: [...stepBox.children].map((r) => r._get()).filter((s) => s.text),
  };
}

async function save() {
  const data = collect();
  if (!data.title) { toast('タイトルを入力してください。', { error: true }); f.title.focus(); return; }
  const noText = [...stepBox.children].find((r) => r._hasImage() && !r._get().text);
  if (noText) { toast('画像を付けた手順に、文章を入力してください。', { error: true }); noText._text.focus(); return; }
  const dups = await checkDuplicates();
  if (dups.length) {
    const ok = await confirmSheet('重複の可能性があります',
      el('div', {}, el('p', {}, '次のレシピが既に登録されています。このまま別のレシピとして保存しますか？'),
        el('ul', {}, dups.map((d) => el('li', {}, el('a', { href: `/recipe?id=${d.id}`, target: '_blank' }, d.title), `（${d.reason === 'url' ? '同じ出典URL' : '同じタイトル'}）`)))),
      '保存する');
    if (!ok) return;
  }
  saveBtn.disabled = true;
  main.inert = true; // 画像を送っている間に内容が変わると、保存した手順とずれるため
  const stepRows = [...stepBox.children].filter((r) => r._get().text); // collect() の steps と同じ並び
  let recipeSaved = false;
  try {
    const res = id
      ? await api(`/recipes/${id}`, { method: 'PUT', body: data })
      : await api('/recipes', { method: 'POST', body: data });
    recipeSaved = true;
    // ここから先で失敗しても、もう一度「保存」を押せば同じレシピへの保存として続きから送れる
    id = res.id;
    originalUrl = data.source_url;
    history.replaceState(null, '', `/recipe-edit?id=${id}`);
    stepRows.forEach((r, i) => r._setId(res.step_ids[i]));
    for (const r of stepRows) if (r._imageChanged()) await r._sendImage();
    dirty = false;
    location.href = `/recipe?id=${id}`;
  } catch (e) {
    showError(recipeSaved ? new Error(`レシピは保存しましたが、手順の画像を保存できませんでした。もう一度「保存」を押してください。（${e.message}）`) : e);
    main.inert = false;
    saveBtn.disabled = false;
  }
}

// ---------- フォルダ ----------
const isFolder = (name) => folders.some((x) => nameKey(x.name) === nameKey(name));

function renderFolders() {
  clear(folderBox).append(
    ...folders.map((x) => {
      const b = el('button', {
        type: 'button', class: 'chip folder', 'aria-pressed': String(chosenFolders.has(x.name)), onclick: () => {
          if (!chosenFolders.delete(x.name)) chosenFolders.add(x.name);
          b.setAttribute('aria-pressed', String(chosenFolders.has(x.name)));
          dirty = true;
        },
      }, folderIcon(x.color), x.name, importedFolders.has(x.name) ? el('span', { class: 'badge warn' }, '候補') : null);
      return b;
    }),
    el('button', { type: 'button', class: 'chip', onclick: newFolderSheet }, icon('plus'), '新しいフォルダ'));
}

function newFolderSheet() {
  const name = el('input', { type: 'text', maxlength: 30, placeholder: '例: 鍋もの' });
  const color = colorPicker(DEFAULT_FOLDER_COLOR);
  const close = sheet('新しいフォルダ', el('div', {}, section({}, field('フォルダ名', name, { stacked: true })), color), {
    done: {
      label: '作成', onclick: async () => {
        if (!name.value.trim()) { toast('フォルダ名を入力してください。', { error: true }); name.focus(); return; }
        try {
          const made = await api('/folders', { method: 'POST', body: { name: name.value, color: color.value } });
          folders.push(made);
          chosenFolders.add(made.name);
          dirty = true;
          renderFolders();
          close();
          toast(`フォルダ「${made.name}」を作成しました`);
        } catch (e) { showError(e); }
      },
    },
  });
  name.focus();
}

// ---------- 画面 ----------
function tagSuggestions(tags) {
  clear(tagSuggest);
  tags.slice(0, 20).forEach((t) => tagSuggest.append(el('button', {
    type: 'button', class: 'chip', onclick: () => {
      const cur = f.tags.value.split(/[,、，]/).map((x) => x.trim()).filter(Boolean);
      if (!cur.includes(t)) { cur.push(t); f.tags.value = cur.join(', '); dirty = true; }
    },
  }, icon('plus'), t)));
}

function render() {
  clear(main).append(
    !id ? section({ title: 'URLから取り込む', footer: '取り込んだ内容はすぐには保存されません。確認・修正してから保存します。' },
      el('div', { class: 'cell' }, urlInput), urlBtn) : '',
    importNotice,
    section({ title: '基本情報' },
      field('タイトル（必須）', f.title, { stacked: true }),
      field('基準の人数', f.servings),
      field('調理時間（分）', f.cook_minutes),
      switchCell('お気に入り', f.is_favorite),
      switchCell('要確認', f.needs_review, { sub: '読み取り誤りがあるかもしれない' })),
    section({ title: '材料', footer: '分量は「1/2個」「大さじ1と1/2」「2〜3本」「適量」などそのまま書けます。グループには A・B などを入れます。' },
      ingBox,
      el('button', { type: 'button', class: 'cell action with-icon', onclick: () => { ingBox.append(ingRow()); ingBox.lastChild._name.focus(); } }, icon('plus'), '材料を追加')),
    section({ title: '材料をテキストから入力', footer: '1行に1材料。「材料名 分量」の形なら、材料名・分量・単位に分けます。【A】などの見出しはグループになります。' },
      el('div', { class: 'cell' }, pasteArea),
      el('button', { type: 'button', class: 'cell action center', onclick: () => doParse(true) }, '材料に追加'),
      el('button', { type: 'button', class: 'cell action center', onclick: () => doParse(false) }, '材料を置き換え')),
    section({ title: '作り方', footer: '手順ごとに画像（JPEG・PNG・WebP）を1枚付けられます。縮小して保存します。' },
      stepBox,
      el('button', { type: 'button', class: 'cell action with-icon', onclick: () => { stepBox.append(stepRow()); renumber(); stepBox.lastChild.querySelector('textarea').focus(); } }, icon('plus'), '手順を追加')),
    section({ title: 'フォルダ', footer: 'タップで付け外しします。複数のフォルダに入れられます。' },
      el('div', { class: 'cell col' }, folderBox)),
    section({ title: 'タグ', footer: 'カンマ（、）で区切ります。候補をタップしても追加できます。' },
      el('div', { class: 'cell col' }, f.tags, tagSuggest)),
    section({ title: '出典' },
      field('出典URL', f.source_url, { stacked: true })),
    section({ title: '画像', footer: 'JPEG・PNG・WebP を選ぶと、縮小して保存します。アップロードした画像があれば、画像URLより優先して表示します。画像URLは出典サイトの画像を参照するだけです。' },
      field('画像をアップロード', imageFile, { stacked: true }),
      field('画像URL', f.image_url, { stacked: true }),
      imageRemove),
    imgPreview,
    section({ title: 'メモ' }, el('div', { class: 'cell' }, f.memo)),
  );
  f.tags.setAttribute('aria-label', 'タグ');
}

(async () => {
  try {
    const [folderData, tags, recipe] = await Promise.all([
      api('/folders'),
      api('/tags').catch(() => ({ items: [] })),
      id ? api(`/recipes/${id}`) : null,
    ]);
    folders = folderData.items;
    render();
    renderFolders();
    baseTags = tags.items.filter((t) => t.kind === 'tag').map((t) => t.name).concat(['主菜', '副菜', '汁物', '作り置き', '時短']).filter((v, i, a) => a.indexOf(v) === i && !isFolder(v));
    tagSuggestions(baseTags);
    if (recipe) {
      f.title.value = recipe.title;
      f.source_url.value = recipe.source_url || '';
      f.image_url.value = recipe.image_url || '';
      savedImage = recipe.uploaded_image_url ? recipeImage(recipe) : null;
      f.servings.value = recipe.servings;
      f.cook_minutes.value = recipe.cook_minutes ?? '';
      f.tags.value = recipe.tag_details.filter((t) => t.kind === 'tag').map((t) => t.name).join(', ');
      recipe.tag_details.filter((t) => t.kind === 'folder').forEach((t) => chosenFolders.add(t.name));
      renderFolders();
      f.memo.value = recipe.memo || '';
      f.is_favorite.checked = !!recipe.is_favorite;
      f.needs_review.checked = !!recipe.needs_review;
      origin = recipe.origin || 'manual';
      originalUrl = recipe.source_url || null;
      setIngredients(recipe.ingredients);
      setSteps(recipe.step_details);
      renderImagePreview();
    } else {
      setIngredients([]);
      setSteps([]);
      const preset = qs('url');
      if (preset) { urlInput.value = preset; doImport(); }
    }
    dirty = false;
  } catch (e) {
    clear(main).append(notice('err', e.message));
  }
})();
