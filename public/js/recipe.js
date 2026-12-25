import { api, el, clear, shell, showError, toast, sheet, confirmSheet, qs, safeUrl, scaledAmount, fmtDate, today, SLOTS } from './core.js';

const id = Number(qs('id'));
const { main, setTitle } = shell({ title: 'レシピ', tab: 'recipes', back: '/recipes' });

let recipe;
let servings = Number(qs('servings')) || 2; // 人数換算のデフォルトは2人分
let wakeLock = null;

async function toggleWakeLock(btn) {
  try {
    if (wakeLock) { await wakeLock.release(); wakeLock = null; }
    else {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; btn.classList.remove('btn-primary'); btn.textContent = '💡 画面を消さない'; });
    }
    btn.classList.toggle('btn-primary', !!wakeLock);
    btn.textContent = wakeLock ? '💡 画面ON中（タップで解除）' : '💡 画面を消さない';
  } catch {
    toast('この端末では画面の常時点灯が使えません。', { error: true });
  }
}
// 別アプリから戻ったら Wake Lock を取り直す
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && wakeLock === null && document.querySelector('#wake.btn-primary')) {
    try { wakeLock = await navigator.wakeLock.request('screen'); } catch { /* noop */ }
  }
});

function ingredientList() {
  const ul = el('ul', { class: 'big-list' });
  const factor = servings / (recipe.servings || 2);
  let group = null;
  for (const ing of recipe.ingredients) {
    if (ing.group_label && ing.group_label !== group) {
      ul.append(el('li', { class: 'group' }, `【${ing.group_label}】`));
    }
    group = ing.group_label || null;
    ul.append(el('li', {},
      el('span', {}, ing.display_name, ing.note ? el('span', { class: 'muted small' }, `（${ing.note}）`) : null),
      el('span', { class: 'amt' }, scaledAmount(ing, factor))));
  }
  if (recipe.ingredients.length === 0) ul.append(el('li', { class: 'muted' }, '材料が登録されていません'));
  return ul;
}

function addToPlanSheet() {
  let slot = 'dinner';
  const date = el('input', { type: 'date', value: today() });
  const sv = el('input', { type: 'number', min: 1, max: 50, value: servings, inputmode: 'numeric' });
  const seg = el('div', { class: 'seg' }, SLOTS.map((s) => el('button', {
    type: 'button', class: s.key === slot ? 'on' : '',
    onclick: (e) => { slot = s.key; [...seg.children].forEach((b) => b.classList.toggle('on', b === e.currentTarget)); },
  }, s.label)));
  const close = sheet('献立に追加', el('div', { class: 'stack' },
    el('label', { class: 'field' }, el('span', {}, '日付'), date),
    el('div', {}, el('div', { class: 'muted small' }, '食事'), seg),
    el('label', { class: 'field' }, el('span', {}, '人数'), sv),
    el('button', {
      class: 'btn-primary btn-block', onclick: async () => {
        try {
          await api('/meals', { method: 'POST', body: { date: date.value, slot, recipe_id: id, servings: Number(sv.value) || 2 } });
          close();
          toast(`${fmtDate(date.value)} の献立に追加しました`);
        } catch (e) { showError(e); }
      },
    }, '追加する')));
}

function render() {
  setTitle(recipe.title);
  const src = safeUrl(recipe.source_url);
  const img = safeUrl(recipe.image_url);
  const favBtn = el('button', { class: 'btn-sm', 'aria-pressed': String(!!recipe.is_favorite) }, recipe.is_favorite ? '★ お気に入り' : '☆ お気に入り');
  favBtn.addEventListener('click', async () => {
    try {
      recipe.is_favorite = recipe.is_favorite ? 0 : 1;
      await api(`/recipes/${id}`, { method: 'PATCH', body: { is_favorite: !!recipe.is_favorite } });
      favBtn.textContent = recipe.is_favorite ? '★ お気に入り' : '☆ お気に入り';
    } catch (e) { showError(e); }
  });

  const out = el('output', {}, `${servings}人分`);
  const ingBox = el('div', {}, ingredientList());
  const setServings = (n) => { servings = Math.min(50, Math.max(1, n)); out.textContent = `${servings}人分`; clear(ingBox).append(ingredientList()); };
  const wakeBtn = el('button', { id: 'wake', class: 'btn-sm', onclick: (e) => toggleWakeLock(e.currentTarget) }, '💡 画面を消さない');

  clear(main).append(el('div', { class: 'stack' },
    img ? el('img', { class: 'hero', src: img, alt: '', referrerpolicy: 'no-referrer', onerror: (e) => e.currentTarget.remove() }) : null,
    el('div', {},
      el('h1', {}, recipe.title),
      el('div', { class: 'muted small', style: { marginTop: '4px' } },
        [recipe.cook_minutes ? `⏱ ${recipe.cook_minutes}分` : null,
          `基準 ${recipe.servings}人分`,
          recipe.cook_count ? `作った回数 ${recipe.cook_count}` : '未調理',
          recipe.last_cooked_on ? `最終 ${fmtDate(recipe.last_cooked_on)}` : null].filter(Boolean).join(' · ')),
      el('div', { class: 'chips', style: { marginTop: '6px' } },
        recipe.needs_review ? el('span', { class: 'badge warn' }, '要確認') : null,
        recipe.tags.map((t) => el('a', { class: 'chip', href: `/recipes?tag=${encodeURIComponent(t)}`, style: { textDecoration: 'none' } }, t)))),
    el('div', { class: 'row' },
      favBtn,
      src ? el('a', { class: 'btn btn-sm', href: src, target: '_blank', rel: 'noopener noreferrer' }, '🔗 元のレシピ') : null,
      wakeBtn),
    recipe.needs_review ? el('div', { class: 'notice' }, 'このレシピは「要確認」です（読み取り誤りの可能性）。内容を確認したら編集画面でチェックを外してください。') : null,
    el('section', { class: 'card' },
      el('div', { class: 'row', style: { marginBottom: '4px' } },
        el('h2', { class: 'grow' }, '材料'),
        el('div', { class: 'servings-ctl' },
          el('button', { class: 'btn-sm btn-icon', 'aria-label': '人数を減らす', onclick: () => setServings(servings - 1) }, '−'),
          out,
          el('button', { class: 'btn-sm btn-icon', 'aria-label': '人数を増やす', onclick: () => setServings(servings + 1) }, '＋'))),
      ingBox),
    el('section', { class: 'card' },
      el('h2', { style: { marginBottom: '4px' } }, '作り方'),
      recipe.steps.length
        ? el('ol', { class: 'steps' }, recipe.steps.map((s) => el('li', {}, el('div', { style: { whiteSpace: 'pre-wrap' } }, s))))
        : el('p', { class: 'muted' }, '手順が登録されていません')),
    recipe.memo ? el('section', { class: 'card' }, el('h2', {}, 'メモ'), el('p', { style: { whiteSpace: 'pre-wrap', marginBottom: 0 } }, recipe.memo)) : null,
    el('div', { class: 'row' },
      el('button', { class: 'btn-primary grow', onclick: addToPlanSheet }, '📅 献立に追加'),
      el('a', { class: 'btn grow', href: `/recipe-edit?id=${id}` }, '✏️ 編集')),
    el('button', {
      class: 'btn-danger btn-ghost btn-block', onclick: async () => {
        if (!(await confirmSheet('レシピを削除', `「${recipe.title}」を削除します。献立に入っている分は自由テキストとして残ります。元に戻せません。`, '削除する', { danger: true }))) return;
        try { await api(`/recipes/${id}`, { method: 'DELETE' }); location.href = '/recipes'; } catch (e) { showError(e); }
      },
    }, 'このレシピを削除'),
  ));
}

(async () => {
  if (!id) { clear(main).append(el('div', { class: 'notice err' }, 'レシピが指定されていません。')); return; }
  try {
    recipe = await api(`/recipes/${id}`);
    render();
  } catch (e) {
    clear(main).append(el('div', { class: 'notice err' }, e.message));
  }
})();
