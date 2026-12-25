import { api, el, clear, shell, showError, toast, sheet, confirmSheet, qs, today, addDays, weekStart, fmtDate, dowLabel, relDay, thumb, SLOTS, SLOT_LABEL, STATUS_LABEL } from './core.js';

const { main } = shell({ title: '献立', tab: 'plan' });

let start = weekStart(qs('week') || qs('date') || today());
let meals = [];

const label = el('div', { class: 'label' });
const weekBox = el('div', { class: 'week' });
const nav = el('div', { class: 'week-nav' },
  el('button', { class: 'btn-icon', 'aria-label': '前の週', onclick: () => go(-7) }, '‹'),
  label,
  el('button', { class: 'btn-icon', 'aria-label': '次の週', onclick: () => go(7) }, '›'));
const thisWeekBtn = el('button', { class: 'btn-sm', onclick: () => { start = weekStart(today()); load(); } }, '今週');
const shopLink = el('a', { class: 'btn btn-sm', href: '/shopping' }, '🛒 この週で買い物リスト');
clear(main).append(
  el('div', { class: 'stack' },
    nav,
    el('div', { class: 'row' },
      thisWeekBtn,
      el('div', { class: 'grow' }),
      shopLink)),
  el('div', { style: { height: '10px' } }),
  weekBox);

function go(days) { start = addDays(start, days); load(); }

async function load() {
  const end = addDays(start, 6);
  label.textContent = `${fmtDate(start, { withDow: false })} 〜 ${fmtDate(end, { withDow: false })}`;
  thisWeekBtn.disabled = start === weekStart(today());
  // 今週なら「今日から週末まで」、それ以外は週全体
  const shopStart = start <= today() && today() <= end ? today() : start;
  shopLink.href = `/shopping?start=${shopStart}&end=${end}`;
  history.replaceState(null, '', `/plan?week=${start}`);
  try {
    const data = await api(`/meals?from=${start}&to=${end}`);
    meals = data.items;
    render();
  } catch (e) { showError(e); }
}

function entryButton(m) {
  const title = m.recipe_title || m.free_text || '（削除されたレシピ）';
  return el('button', { type: 'button', class: `entry ${m.status} ${m.recipe_id ? '' : 'free'}`, onclick: () => entrySheet(m) },
    el('span', { class: 't' }, title),
    m.servings !== 2 ? el('span', { class: 'badge' }, `${m.servings}人`) : null,
    m.status === 'cooked' ? el('span', { class: 'st', 'aria-label': '作った' }, m.rating ? '★'.repeat(m.rating) : '✓') : null,
    m.status === 'skipped' ? el('span', { class: 'badge' }, 'スキップ') : null);
}

function render() {
  clear(weekBox);
  const t = today();
  for (let i = 0; i < 7; i++) {
    const date = addDays(start, i);
    const d = dowLabel(date);
    const day = el('section', { class: `day ${date === t ? 'today' : ''}`, id: `d-${date}` },
      el('div', { class: 'day-head' },
        el('span', { class: `dow ${d === '日' ? 'sun' : d === '土' ? 'sat' : ''}` }, fmtDate(date)),
        relDay(date) ? el('span', { class: 'badge' }, relDay(date)) : null),
      SLOTS.map((s) => el('div', { class: 'slot' },
        el('div', { class: 'slot-label' }, s.label),
        el('div', { class: 'slot-items' },
          meals.filter((m) => m.date === date && m.slot === s.key).map(entryButton),
          el('button', { type: 'button', class: 'add-entry', onclick: () => addSheet(date, s.key), 'aria-label': `${fmtDate(date)} ${s.label}に追加` }, '＋')))));
    weekBox.append(day);
  }
  const target = qs('date');
  if (target) document.getElementById(`d-${target}`)?.scrollIntoView({ block: 'center' });
}

// ---------- 追加シート ----------
function addSheet(date, slot) {
  const servings = el('input', { type: 'number', min: 1, max: 50, value: 2, inputmode: 'numeric', style: { width: '90px' } });
  const results = el('div', { class: 'pick-list' });
  const search = el('input', { type: 'search', placeholder: 'レシピ名で検索', enterkeyhint: 'search' });
  const freeInput = el('input', { type: 'text', placeholder: '例: 外食、残り物', maxlength: 100 });
  let tab = 'search';
  let added = 0;

  async function add(body) {
    try {
      await api('/meals', { method: 'POST', body: { date, slot, servings: Number(servings.value) || 2, ...body } });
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
      if (!items.length) results.append(el('div', { class: 'empty' }, emptyText));
      items.forEach((r) => results.append(el('button', { type: 'button', onclick: () => add({ recipe_id: r.id }) },
        thumb(r.image_url, '🍳', 'thumb'),
        el('span', { class: 'grow' }, r.is_favorite ? '★ ' : '', r.title,
          el('div', { class: 'muted small' }, r.last_cooked_on ? `最終 ${fmtDate(r.last_cooked_on, { withDow: false })} · ${r.cook_count}回` : '未調理')))));
    } catch (e) { clear(results); showError(e); }
  }

  let timer;
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => showRecipes({ q: search.value.trim(), sort: 'title' }, '見つかりませんでした'), 250); });

  const panes = {
    search: () => [search],
    fav: () => [],
    recent: () => [],
    free: () => [
      el('div', { class: 'row nowrap' }, el('div', { class: 'grow' }, freeInput),
        el('button', { class: 'btn-primary', onclick: () => { if (freeInput.value.trim()) { add({ free_text: freeInput.value.trim() }); freeInput.value = ''; } } }, '追加')),
      el('div', { class: 'chips', style: { marginTop: '8px' } },
        ['外食', '残り物', 'お弁当', 'テイクアウト', '冷凍食品'].map((t) => el('button', { class: 'chip', onclick: () => add({ free_text: t }) }, t))),
    ],
  };
  const paneBox = el('div', { style: { marginTop: '10px' } });
  const seg = el('div', { class: 'seg', style: { display: 'flex' } });
  const tabs = [['search', '検索'], ['fav', 'お気に入り'], ['recent', '最近作った'], ['free', '自由入力']];
  const switchTab = (k) => {
    tab = k;
    [...seg.children].forEach((b) => b.classList.toggle('on', b.dataset.k === k));
    clear(paneBox).append(...panes[k]());
    clear(results);
    if (k === 'search') showRecipes({ q: search.value.trim(), sort: search.value.trim() ? 'title' : 'least_recent' }, 'レシピがありません。先にレシピを登録してください。');
    if (k === 'fav') showRecipes({ fav: '1', sort: 'least_recent' }, 'お気に入りのレシピがありません。');
    if (k === 'recent') showRecipes({ sort: 'last_cooked' }, 'まだ作った記録がありません。');
  };
  tabs.forEach(([k, l]) => seg.append(el('button', { type: 'button', class: 'grow', dataset: { k }, onclick: () => switchTab(k) }, l)));

  sheet(`${fmtDate(date)} ${SLOT_LABEL[slot]}に追加`, el('div', {},
    el('div', { class: 'row' }, el('span', { class: 'muted' }, '人数'), servings, el('span', { class: 'muted small' }, '人（買い物リストの分量に反映）')),
    el('div', { style: { height: '10px' } }),
    seg, paneBox, results));
  switchTab(tab);
  if (window.matchMedia('(min-width: 700px)').matches) search.focus();
}

// ---------- エントリ詳細シート ----------
function entrySheet(m) {
  let status = m.status;
  let rating = m.rating || null;
  const memo = el('textarea', { placeholder: '作った時のメモ（味付け・感想など）' });
  memo.value = m.memo || '';
  const servings = el('input', { type: 'number', min: 1, max: 50, value: m.servings, inputmode: 'numeric' });
  const date = el('input', { type: 'date', value: m.date });
  const slotSel = el('select', {}, SLOTS.map((s) => el('option', { value: s.key, selected: s.key === m.slot }, s.label)));

  const statusSeg = el('div', { class: 'seg', style: { display: 'flex' } });
  const ratingBox = el('div', { class: 'stars', role: 'radiogroup', 'aria-label': '評価' });
  const renderStatus = () => [...statusSeg.children].forEach((b) => b.classList.toggle('on', b.dataset.k === status));
  const renderStars = () => {
    clear(ratingBox);
    for (let i = 1; i <= 5; i++) {
      ratingBox.append(el('button', {
        type: 'button', class: rating && i <= rating ? 'on' : '', 'aria-label': `★${i}`,
        onclick: () => { rating = rating === i ? null : i; renderStars(); },
      }, '★'));
    }
  };
  ['planned', 'cooked', 'skipped'].forEach((k) => statusSeg.append(el('button', {
    type: 'button', class: 'grow', dataset: { k }, onclick: () => { status = k; renderStatus(); },
  }, STATUS_LABEL[k])));
  renderStatus();
  renderStars();

  const title = m.recipe_title || m.free_text || '（削除されたレシピ）';
  const close = sheet(title, el('div', { class: 'stack' },
    m.recipe_id ? el('a', { class: 'btn btn-block', href: `/recipe?id=${m.recipe_id}&servings=${m.servings}` }, '📖 レシピを見る') : null,
    el('div', {}, el('div', { class: 'muted small' }, '状態'), statusSeg),
    el('div', {}, el('div', { class: 'muted small' }, '評価（作った時）'), ratingBox),
    el('label', { class: 'field' }, el('span', {}, 'メモ'), memo),
    el('div', { class: 'row nowrap' },
      el('label', { class: 'field grow' }, el('span', {}, '人数'), servings),
      el('label', { class: 'field grow' }, el('span', {}, '日付'), date),
      el('label', { class: 'field grow' }, el('span', {}, '食事'), slotSel)),
    el('button', {
      class: 'btn-primary btn-block', onclick: async () => {
        try {
          await api(`/meals/${m.id}`, {
            method: 'PATCH',
            body: { status, rating, memo: memo.value, servings: Number(servings.value) || 2, date: date.value, slot: slotSel.value },
          });
          close();
          toast(status === 'cooked' ? '「作った」を記録しました' : '保存しました');
          load();
        } catch (e) { showError(e); }
      },
    }, '保存'),
    el('button', {
      class: 'btn-ghost btn-danger btn-block', onclick: async () => {
        if (!(await confirmSheet('献立から外す', `「${title}」を献立から外します。`, '外す', { danger: true }))) return;
        try { await api(`/meals/${m.id}`, { method: 'DELETE' }); close(); load(); } catch (e) { showError(e); }
      },
    }, '献立から外す')));
}

load();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(); });
