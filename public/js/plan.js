import { api, el, clear, shell, showError, toast, sheet, confirmSheet, qs, today, addDays, weekStart, fmtDate, dowLabel, relDay, thumb, recipeImage, section, cell, field, stepper, segmented, searchField, empty, icon, weekTable, tableWidth, SLOTS, SLOT_LABEL, STATUS_LABEL } from './core.js';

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

async function load() {
  const end = addDays(start, 6);
  label.textContent = `${fmtDate(start, { withDow: false })} 〜 ${fmtDate(end, { withDow: false })}`;
  thisWeekBtn.classList.toggle('hidden', start === weekStart(today()));
  // 今週なら「今日から週末まで」、それ以外は週全体
  const shopStart = start <= today() && today() <= end ? today() : start;
  shopLink.href = `/shopping?start=${shopStart}&end=${end}`;
  syncUrl();
  try {
    const data = await api(`/meals?from=${start}&to=${end}`);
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

  async function showRecipes(params, emptyText) {
    clear(results).append(el('div', { class: 'loading' }, '読み込み中…'));
    try {
      const { items } = await api(`/recipes?${new URLSearchParams({ limit: '30', ...params })}`);
      clear(results);
      if (!items.length) { results.append(empty('book', emptyText)); return; }
      results.append(el('div', { class: 'group' }, items.map((r) => el('button', { type: 'button', class: 'cell', onclick: () => add({ recipe_id: r.id }) },
        thumb(recipeImage(r), 'sm'),
        el('span', { class: 'grow' },
          el('span', { class: 't' }, r.is_favorite ? icon('starFill', 'inline-star') : null, r.title),
          el('span', { class: 's' }, r.last_cooked_on ? `最終 ${fmtDate(r.last_cooked_on, { withDow: false })}・${r.cook_count}回` : '未調理'))))));
    } catch (e) { clear(results); showError(e); }
  }

  let timer;
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => showRecipes({ q: search.value.trim(), sort: 'title' }, '見つかりませんでした'), 250); });

  const panes = {
    search: () => [searchField(search)],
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
    clear(paneBox).append(...panes[k]());
    clear(results);
    if (k === 'search') showRecipes({ q: search.value.trim(), sort: search.value.trim() ? 'title' : 'least_recent' }, 'レシピがありません。先にレシピを登録してください。');
    if (k === 'fav') showRecipes({ fav: '1', sort: 'least_recent' }, 'お気に入りのレシピがありません。');
    if (k === 'recent') showRecipes({ sort: 'last_cooked' }, 'まだ作った記録がありません。');
  };
  const seg = segmented([['search', '検索'], ['fav', 'お気に入り'], ['recent', '最近'], ['free', '自由入力']], 'search', switchTab, '選び方');

  sheet(`${fmtDate(date)} ${SLOT_LABEL[slot]}に追加`, el('div', {},
    section({ footer: '買い物リストの分量に反映されます。' }, field('人数', servings)),
    el('div', { style: { height: '16px' } }),
    seg, paneBox, results));
  switchTab('search');
}

// ---------- エントリ詳細シート ----------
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
        if (!(await confirmSheet('献立から外しますか？', `「${title}」を献立から外します。`, '献立から外す', { danger: true }))) return;
        try { await api(`/meals/${m.id}`, { method: 'DELETE' }); close(); load(); } catch (e) { showError(e); }
      },
    }, '献立から外す'))), { done: { label: '保存', onclick: save } });
}

load();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(); });
