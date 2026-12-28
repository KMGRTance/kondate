import { api, el, clear, shell, showError, toast, sheet, confirmSheet, qs, today, addDays, weekStart, fmtDate, dowLabel, relDay, thumb, recipeImage, section, cell, field, stepper, segmented, searchField, empty, notice, icon, folderIcon, weekTable, tableWidth, SLOTS, SLOT_LABEL, STATUS_LABEL } from './core.js';

const { main } = shell({ title: '献立', tab: 'plan', wide: 'table' });

// 表示は幅で3通り: iPhone は1日ずつ、iPad 縦向きは7日の縦並び、それより広ければ表
const phone = matchMedia('(max-width: 767px)');
let scrollTarget = qs('date');
let start = weekStart(qs('week') || qs('date') || today());
let selected = qs('date') || (start === weekStart(today()) ? today() : start); // 1日表示で選んでいる日
let meals = [];

const label = el('div', { class: 'label' });
const weekBox = el('div', { class: 'week' });
const thisWeekBtn = el('button', { type: 'button', class: 'btn plain', onclick: () => { start = weekStart(today()); selected = today(); load(); } }, '今週');
const shopLink = cell({ ico: 'cart', title: 'この週の買い物リストを作る', href: '/shopping' });
clear(main).append(
  el('div', { class: 'week-nav' },
    el('button', { type: 'button', class: 'icon-btn', 'aria-label': '前の週', onclick: () => go(-7) }, icon('back')),
    label,
    thisWeekBtn,
    el('button', { type: 'button', class: 'icon-btn', 'aria-label': '次の週', onclick: () => go(7) }, icon('chevron'))),
  weekBox,
  section({}, shopLink));

function go(days) { start = addDays(start, days); selected = addDays(selected, days); load(); }
function syncUrl() { history.replaceState(null, '', `/plan?week=${start}${phone.matches ? `&date=${selected}` : ''}`); }

let loadSeq = 0;
async function load() {
  const my = ++loadSeq;
  const end = addDays(start, 6);
  label.textContent = `${fmtDate(start, { withDow: false })} 〜 ${fmtDate(end, { withDow: false })}`;
  thisWeekBtn.classList.toggle('hidden', start === weekStart(today()));
  // 今週なら「今日から週末まで」、それ以外は週全体
  const shopStart = start <= today() && today() <= end ? today() : start;
  shopLink.href = `/shopping?start=${shopStart}&end=${end}`;
  syncUrl();
  try {
    const data = await api(`/meals?from=${start}&to=${end}`);
    if (my !== loadSeq) return; // 後から始めた読み込みを、古い結果で上書きしない
    meals = data.items;
    render();
  } catch (e) { showError(e); }
}

function entryButton(m) {
  const title = m.recipe_title || m.free_text || '（削除されたレシピ）';
  return el('button', { type: 'button', class: `entry ${m.status}`, onclick: () => entrySheet(m) },
    el('span', { class: 't' }, title),
    m.servings !== 2 ? el('span', { class: 'badge' }, `${m.servings}人`) : null,
    m.status === 'cooked' ? el('span', { class: 'st', role: 'img', 'aria-label': m.rating ? `作った・評価${m.rating}` : '作った' },
      icon('checkFill'), m.rating ? [icon('starFill', 'inline-star'), m.rating] : null) : null,
    m.status === 'skipped' ? el('span', { class: 'badge' }, 'スキップ') : null);
}

const addButton = (date, s) => el('button', { type: 'button', class: 'icon-btn', onclick: () => addSheet(date, s.key), 'aria-label': `${fmtDate(date)} ${s.label}に追加` }, icon('plus'));

function daySection(date) {
  const day = section({ title: fmtDate(date), trailing: relDay(date) ? el('span', { class: `badge ${date === today() ? 'now' : ''}` }, relDay(date)) : null },
    SLOTS.map((s) => el('div', { class: 'cell slot' },
      el('div', { class: 'slot-label' }, s.label),
      el('div', { class: 'slot-items' }, meals.filter((m) => m.date === date && m.slot === s.key).map(entryButton)),
      addButton(date, s))));
  day.id = `d-${date}`;
  return day;
}

/** 曜日と日付の並び。点は左から朝・昼・夜で、塗りつぶしは献立あり */
function dayStrip(dates) {
  return el('div', { class: 'day-strip', role: 'group', 'aria-label': '日付を選ぶ' }, dates.map((date) => {
    const filled = SLOTS.filter((s) => meals.some((m) => m.date === date && m.slot === s.key));
    return el('button', {
      type: 'button', class: date === today() ? 'now' : '', dataset: { date }, 'aria-pressed': String(date === selected),
      'aria-label': `${fmtDate(date)} ${relDay(date)} ${filled.length ? `${filled.map((s) => s.label).join('・')}の献立あり` : '献立なし'}`,
      onclick: () => { selected = date; syncUrl(); render(); weekBox.querySelector(`[data-date="${date}"]`)?.focus({ preventScroll: true }); },
    },
    el('span', {}, dowLabel(date)), el('b', {}, Number(date.slice(8))),
    el('span', { class: 'dots' }, SLOTS.map((s) => el('i', { class: filled.includes(s) ? 'on' : '' }))));
  }));
}

function render() {
  const dates = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  clear(weekBox);
  if (phone.matches) weekBox.append(dayStrip(dates), daySection(selected));
  else if (tableWidth.matches) weekBox.append(weekTable(start, meals, { entry: entryButton, add: addButton }));
  else weekBox.append(...dates.map(daySection));
  if (scrollTarget && !phone.matches) document.getElementById(`d-${scrollTarget}`)?.scrollIntoView({ block: 'center' });
  scrollTarget = null;
}
phone.addEventListener('change', render);
tableWidth.addEventListener('change', render);

// ---------- 追加シート ----------
function addSheet(date, slot) {
  const servings = stepper(2);
  const results = el('div', { class: 'pick' });
  const search = el('input', { type: 'search', placeholder: 'レシピ名で検索', enterkeyhint: 'search' });
  const freeInput = el('input', { type: 'text', placeholder: '例: 外食、残り物', maxlength: 100 });
  let added = 0;

  async function add(body) {
    try {
      await api('/meals', { method: 'POST', body: { date, slot, servings: servings.value, ...body } });
      added++;
      toast(`追加しました（${added}品）。続けて追加できます。`);
      load();
    } catch (e) { showError(e); }
  }

  const recipeRow = (r) => el('button', { type: 'button', class: 'cell', onclick: () => add({ recipe_id: r.id }) },
    thumb(recipeImage(r), 'sm'),
    el('span', { class: 'grow' },
      el('span', { class: 't' }, r.is_favorite ? icon('starFill', 'inline-star') : null, r.title),
      el('span', { class: 's' }, r.last_cooked_on ? `最終 ${fmtDate(r.last_cooked_on, { withDow: false })}・${r.cook_count}回` : '未調理')));

  let seq = 0; // タブやフォルダを切り替えた後に、前の読み込み結果を出さないための番号
  const startLoading = () => { clear(results).append(el('div', { class: 'loading' }, '読み込み中…')); return ++seq; };

  async function showRecipes(params, emptyText) {
    const my = startLoading();
    try {
      const { items } = await api(`/recipes?${new URLSearchParams({ limit: '30', ...params })}`);
      if (my !== seq) return;
      clear(results).append(items.length ? el('div', { class: 'group' }, items.map(recipeRow)) : empty('book', emptyText));
    } catch (e) { if (my === seq) { clear(results); showError(e); } }
  }

  // ----- フォルダ: 一覧 → フォルダの中のレシピ -----
  let gridScroll = 0;
  const scroller = () => results.closest('.sheet-body');

  async function showFolders() {
    const my = startLoading();
    try {
      const data = await api('/folders');
      if (my !== seq) return;
      renderFolders([{ id: 'untagged', name: '未分類', color: '#9a9a9a', count: data.untagged_count }, ...data.items]);
    } catch (e) { if (my === seq) clear(results).append(notice('err', e.message)); }
  }

  function renderFolders(folders, from) {
    seq++;
    clear(results).append(el('div', { class: 'folder-grid' }, folders.map((f) => el('button', {
      type: 'button', class: 'folder-card', dataset: { id: f.id }, onclick: () => { gridScroll = scroller().scrollTop; openFolder(f, folders); },
    }, folderIcon(f.color), el('span', { class: 'grow' }, el('span', { class: 't' }, f.name), el('span', { class: 's' }, `${f.count}件`))))));
    if (!from) return;
    scroller().scrollTop = gridScroll;
    results.querySelector(`[data-id="${from.id}"]`).focus({ preventScroll: true });
  }

  async function openFolder(f, folders) {
    const my = startLoading();
    const heading = el('h2', { tabindex: '-1' }, f.name);
    const list = el('div', { class: 'group' });
    const more = el('button', { type: 'button', class: 'btn large btn-block' }, 'もっと見る');
    results.prepend(el('div', { class: 'folder-head' },
      el('button', { type: 'button', class: 'btn plain back', onclick: () => renderFolders(folders, f) }, icon('back'), 'フォルダ'),
      el('div', { class: 'name' }, folderIcon(f.color), heading, el('span', { class: 'muted' }, `${f.count}件`))));
    scroller().scrollTop = 0;
    heading.focus({ preventScroll: true });
    const loadPage = async () => {
      more.disabled = true;
      try {
        const { items, has_more } = await api(`/recipes?${new URLSearchParams({
          ...(f.id === 'untagged' ? { untagged: '1' } : { tag: f.name }), sort: 'least_recent', limit: '100', offset: String(list.children.length),
        })}`);
        if (my !== seq) return;
        results.querySelector('.loading')?.remove();
        list.append(...items.map(recipeRow));
        if (list.children.length) results.append(list);
        else results.append(empty('book', 'このフォルダにはまだレシピがありません。'));
        if (has_more) results.append(more); else more.remove();
      } catch (e) { if (my === seq) { results.querySelector('.loading')?.remove(); showError(e); } }
      more.disabled = false;
    };
    more.addEventListener('click', loadPage);
    await loadPage();
  }

  let timer;
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => showRecipes({ q: search.value.trim(), sort: 'title' }, '見つかりませんでした'), 250); });

  const panes = {
    search: () => [searchField(search)],
    folder: () => [],
    fav: () => [],
    recent: () => [],
    free: () => [
      el('div', { class: 'group' }, field('内容', freeInput),
        el('button', { type: 'button', class: 'cell action center', onclick: () => { if (freeInput.value.trim()) { add({ free_text: freeInput.value.trim() }); freeInput.value = ''; } } }, '追加')),
      el('div', { class: 'chips', style: { marginTop: '14px' } },
        ['外食', '残り物', 'お弁当', 'テイクアウト', '冷凍食品'].map((t) => el('button', { type: 'button', class: 'chip', onclick: () => add({ free_text: t }) }, t))),
    ],
  };
  const paneBox = el('div', { style: { marginTop: '14px' } });
  const switchTab = (k) => {
    clearTimeout(timer);
    seq++;
    clear(paneBox).append(...panes[k]());
    clear(results);
    if (k === 'search') showRecipes({ q: search.value.trim(), sort: search.value.trim() ? 'title' : 'least_recent' }, 'レシピがありません。先にレシピを登録してください。');
    if (k === 'folder') showFolders();
    if (k === 'fav') showRecipes({ fav: '1', sort: 'least_recent' }, 'お気に入りのレシピがありません。');
    if (k === 'recent') showRecipes({ sort: 'last_cooked' }, 'まだ作った記録がありません。');
  };
  const seg = segmented([['search', '検索'], ['folder', 'フォルダ'], ['fav', 'お気に入り'], ['recent', '最近'], ['free', '自由入力']], 'search', switchTab, '選び方');
  seg.classList.add('fit');

  sheet(`${fmtDate(date)} ${SLOT_LABEL[slot]}に追加`, el('div', {},
    section({ footer: '買い物リストの分量に反映されます。' }, field('人数', servings)),
    el('div', { style: { height: '16px' } }),
    seg, paneBox, results));
  switchTab('search');
}

// ---------- エントリ詳細シート ----------
/** 献立から外した直後の取り消し。deleted は DELETE /meals/:id が返した、消す直前の内容 */
async function undoRemove(deleted) {
  try {
    await api('/meals', { method: 'POST', body: deleted });
    toast('元に戻しました');
    load();
  } catch (e) {
    console.error(e);
    toast(e.message, { error: true, ms: 8000, action: { label: '再試行', onclick: () => undoRemove(deleted) } });
  }
}

function entrySheet(m) {
  let rating = m.rating || null;
  const memo = el('textarea', { placeholder: '味付け・感想など', 'aria-label': 'メモ' });
  memo.value = m.memo || '';
  const servings = stepper(m.servings);
  const date = el('input', { type: 'date', value: m.date });
  const slotSel = el('select', {}, SLOTS.map((s) => el('option', { value: s.key, selected: s.key === m.slot }, s.label)));
  const statusSeg = segmented(['planned', 'cooked', 'skipped'].map((k) => [k, STATUS_LABEL[k]]), m.status, null, '状態');
  const ratingBox = el('div', { class: 'stars', role: 'group' });
  const renderStars = () => {
    [...ratingBox.children].forEach((b, i) => {
      const on = !!rating && i < rating;
      b.className = on ? 'on' : '';
      b.setAttribute('aria-pressed', String(on));
      clear(b).append(icon(on ? 'starFill' : 'star'));
    });
  };
  for (let i = 1; i <= 5; i++) {
    ratingBox.append(el('button', {
      type: 'button', 'aria-label': `星${i}`,
      onclick: () => { rating = rating === i ? null : i; renderStars(); ratingBox.dispatchEvent(new Event('input', { bubbles: true })); },
    }));
  }
  renderStars();

  const title = m.recipe_title || m.free_text || '（削除されたレシピ）';
  const save = async () => {
    const status = statusSeg.value;
    try {
      await api(`/meals/${m.id}`, {
        method: 'PATCH',
        body: { status, rating, memo: memo.value, servings: servings.value, date: date.value, slot: slotSel.value },
      });
      close();
      toast(status === 'cooked' ? '「作った」を記録しました' : '保存しました');
      load();
    } catch (e) { showError(e); }
  };
  const close = sheet(title, el('div', {},
    statusSeg,
    m.recipe_id ? section({}, cell({ ico: 'book', title: 'レシピを見る', href: `/recipe?id=${m.recipe_id}&servings=${m.servings}` })) : null,
    section({}, field('日付', date), field('食事', slotSel), field('人数', servings)),
    section({ title: '作った時の記録' }, field('評価', ratingBox), el('div', { class: 'cell' }, memo)),
    section({}, el('button', {
      type: 'button', class: 'cell destructive center', onclick: async () => {
        const message = [`「${title}」を献立から外します。`,
          m.recipe_id ? 'レシピ自体は消えません。' : '', // 自由入力の枠には、残るレシピが無い
          m.status === 'cooked' ? '作った記録・評価・メモも消えます。' : ''].join('');
        if (!(await confirmSheet('献立から外しますか？', message, '献立から外す', { danger: true }))) return;
        try {
          const { deleted } = await api(`/meals/${m.id}`, { method: 'DELETE' });
          close();
          toast('献立から外しました', deleted ? { action: { label: '取り消す', onclick: () => undoRemove(deleted) } } : {});
          load();
        } catch (e) { showError(e); }
      },
    }, '献立から外す'))), { done: { label: '保存', onclick: save } });
}

load();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(); });
