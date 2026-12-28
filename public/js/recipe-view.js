// レシピの中身。単独の画面（/recipe）と、広い画面の2列表示（/recipes）で共用する
import { api, el, clear, showError, toast, sheet, confirmSheet, section, field, stepper, segmented, switchInput, switchCell, barButton, notice, icon, safeUrl, recipeImage, scaledAmount, fmtDate, today, tagLabel, SLOTS } from './core.js';

// ---------- 画面を消さない（Wake Lock） ----------
const wakeSwitch = switchInput();
async function applyWakeLock() {
  try {
    if (wakeSwitch.checked) wakeLock = await navigator.wakeLock.request('screen');
    else { await wakeLock?.release(); wakeLock = null; }
  } catch {
    wakeSwitch.checked = false;
    toast('この端末では画面の常時点灯が使えません。', { error: true });
  }
}
let wakeLock = null;
wakeSwitch.addEventListener('change', applyWakeLock);
// 別アプリに移ると OS が解除するので、戻ったら取り直す
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && wakeSwitch.checked) applyWakeLock(); });

/**
 * host にレシピを表示する。actions は「お気に入り」「編集」ボタン。
 * onLoad(recipe): 読み込み後、onFavorite(recipe): お気に入りの切り替え後に呼ぶ
 */
export function recipeView(host, id, { servings = 2, onLoad, onFavorite } = {}) {
  let recipe;
  const favBtn = barButton({ ico: 'star', label: 'お気に入り', onclick: toggleFavorite });
  const actions = [favBtn, barButton({ ico: 'pencil', label: '編集', href: `/recipe-edit?id=${id}` })];

  function renderFavorite() {
    favBtn.classList.toggle('on', !!recipe.is_favorite);
    favBtn.setAttribute('aria-pressed', String(!!recipe.is_favorite));
    clear(favBtn).append(icon(recipe.is_favorite ? 'starFill' : 'star'));
  }
  async function toggleFavorite() {
    if (!recipe) return;
    const next = recipe.is_favorite ? 0 : 1;
    try {
      await api(`/recipes/${id}`, { method: 'PATCH', body: { is_favorite: !!next } });
      recipe.is_favorite = next;
      renderFavorite();
      onFavorite?.(recipe);
    } catch (e) { showError(e); }
  }

  function ingredientList() {
    const rows = [];
    const factor = servings / (recipe.servings || 2);
    let group = null;
    for (const ing of recipe.ingredients) {
      if (ing.group_label && ing.group_label !== group) rows.push(el('div', { class: 'cell ing g' }, ing.group_label));
      group = ing.group_label || null;
      rows.push(el('div', { class: 'cell ing' },
        el('span', {}, ing.display_name, ing.note ? el('span', { class: 'muted small' }, `（${ing.note}）`) : null),
        el('span', { class: 'amt' }, scaledAmount(ing, factor))));
    }
    if (!rows.length) rows.push(el('div', { class: 'cell muted' }, '材料が登録されていません'));
    return rows;
  }

  function addToPlanSheet() {
    const date = el('input', { type: 'date', value: today() });
    const sv = stepper(servings);
    const seg = segmented(SLOTS.map((s) => [s.key, s.label]), 'dinner', null, '食事');
    const close = sheet('献立に追加', el('div', {},
      seg,
      section({}, field('日付', date), field('人数', sv))),
    {
      done: {
        label: '追加', onclick: async () => {
          try {
            await api('/meals', { method: 'POST', body: { date: date.value, slot: seg.value, recipe_id: id, servings: sv.value } });
            close();
            toast(`${fmtDate(date.value)} の献立に追加しました`);
          } catch (e) { showError(e); }
        },
      },
    });
  }

  async function removeRecipe() {
    if (!(await confirmSheet('レシピを削除しますか？', `「${recipe.title}」を削除します。献立に入っている分は自由テキストとして残ります。元に戻せません。`, 'レシピを削除', { danger: true }))) return;
    try { await api(`/recipes/${id}`, { method: 'DELETE' }); location.href = '/recipes'; } catch (e) { showError(e); }
  }

  function render() {
    renderFavorite();
    onLoad?.(recipe);
    const src = safeUrl(recipe.source_url);
    const img = recipeImage(recipe);
    const ingBox = el('div', { style: { display: 'contents' } }, ingredientList());
    const sv = stepper(servings);
    sv.addEventListener('input', () => { servings = sv.value; clear(ingBox).append(...ingredientList()); });

    clear(host).append(...[
      img ? el('img', { class: 'hero', src: img, alt: '', referrerpolicy: 'no-referrer', onerror: (e) => e.currentTarget.remove() }) : null,
      el('p', { class: 'meta' },
        [recipe.cook_minutes ? `${recipe.cook_minutes}分` : null,
          `基準 ${recipe.servings}人分`,
          recipe.cook_count ? `作った回数 ${recipe.cook_count}` : '未調理',
          recipe.last_cooked_on ? `最終 ${fmtDate(recipe.last_cooked_on)}` : null].filter(Boolean).join('・')),
      recipe.tag_details.length ? el('div', { class: 'chips' }, recipe.tag_details.map((t) => el('a', { class: 'chip', href: t.kind === 'folder' ? `/recipes?folder=${t.id}` : `/recipes?tag=${encodeURIComponent(t.name)}` }, tagLabel(t)))) : null,
      recipe.needs_review ? notice('', el('strong', {}, '要確認'), el('div', {}, '読み取り誤りの可能性があります。内容を確認したら、編集画面で「要確認」をオフにしてください。')) : null,
      el('button', { type: 'button', class: 'btn prominent large btn-block', onclick: addToPlanSheet }, icon('calendar'), '献立に追加'),
      section({ title: '材料' }, field('人数', sv), ingBox),
      section({ title: '作り方' },
        switchCell('画面を消さない', wakeSwitch, { ico: 'sun' }),
        recipe.step_details.length
          ? el('ol', { class: 'steps cell', style: { display: 'block', padding: 0 } }, recipe.step_details.map((s, i) => el('li', { class: 'cell' }, el('span', { class: 'num', 'aria-hidden': 'true' }, i + 1), el('div', { class: 'grow' }, el('div', { class: 'pre' }, s.text),
            s.image_url ? el('img', { class: 'step-img', src: s.image_url, alt: `手順${i + 1}の画像`, loading: 'lazy', onerror: (e) => e.currentTarget.remove() }) : null))))
          : el('div', { class: 'cell muted' }, '手順が登録されていません')),
      recipe.memo ? section({ title: 'メモ' }, el('div', { class: 'cell pre' }, recipe.memo)) : null,
      src ? section({}, el('a', { class: 'cell with-icon', href: src, target: '_blank', rel: 'noopener noreferrer' }, icon('link'), el('span', { class: 'grow' }, el('span', { class: 't' }, '元のレシピを開く'), el('span', { class: 's' }, new URL(src).hostname)))) : null,
      section({}, el('button', { type: 'button', class: 'cell destructive center', onclick: removeRecipe }, 'このレシピを削除')),
    ].filter(Boolean));
  }

  async function load() {
    try {
      const data = await api(`/recipes/${id}`);
      if (!host.isConnected) return; // 読み込み中に別のレシピが選ばれた
      recipe = data;
      render();
    } catch (e) {
      if (host.isConnected) clear(host).append(notice('err', e.message));
    }
  }
  return { actions, load };
}
