import { api, el, clear, shell, showError, toast, sheet, confirmSheet, qs, fmtDate, copyText, CATEGORIES, SLOT_LABEL } from './core.js';

const id = Number(qs('id'));
const { main, setTitle } = shell({ title: '買い物リスト', tab: 'shopping', back: '/shopping' });

let list = null;
let hideDone = localStorage.getItem('kondate.hideDone') === '1';

const progress = el('div', { class: 'progress' }, el('div', { style: { width: '0%' } }));
const progressText = el('span', { class: 'muted small' });
const itemsBox = el('div');
const hideBtn = el('button', { class: `chip ${hideDone ? 'on' : ''}`, type: 'button' }, '済みを隠す');
hideBtn.addEventListener('click', () => {
  hideDone = !hideDone;
  localStorage.setItem('kondate.hideDone', hideDone ? '1' : '0');
  hideBtn.classList.toggle('on', hideDone);
  render();
});

const catOrder = (c) => { const i = CATEGORIES.indexOf(c); return i < 0 ? 99 : i; };

async function patchItem(item, body) {
  const prev = { ...item };
  Object.assign(item, body);
  render();
  try {
    await api(`/shopping-lists/${id}/items/${item.id}`, { method: 'PATCH', body });
  } catch (e) {
    Object.assign(item, prev); // 失敗したら元に戻す
    render();
    showError(e);
  }
}

function sourcesSheet(item) {
  let sources = [];
  try { sources = JSON.parse(item.sources_json || '[]'); } catch { /* noop */ }
  sheet(item.name, el('div', { class: 'stack' },
    item.amount_text ? el('div', {}, '合計: ', el('strong', {}, item.amount_text)) : null,
    sources.length
      ? el('ul', {}, sources.map((s) => el('li', {}, `${fmtDate(s.date)} ${SLOT_LABEL[s.slot] || ''} ${s.title}`, s.amount ? el('span', { class: 'muted' }, ` … ${s.amount}`) : null)))
      : el('p', { class: 'muted' }, item.is_manual ? '手動で追加した項目です。' : '由来の情報がありません。'),
    el('button', {
      class: 'btn-ghost btn-danger btn-block', onclick: async () => {
        try {
          await api(`/shopping-lists/${id}/items/${item.id}`, { method: 'DELETE' });
          list.items = list.items.filter((x) => x.id !== item.id);
          document.querySelector('.sheet-backdrop')?.remove();
          render();
        } catch (e) { showError(e); }
      },
    }, 'この項目を削除')));
}

function itemRow(item) {
  const cb = el('input', { type: 'checkbox', checked: !!item.checked, 'aria-label': `${item.name}を買った` });
  cb.addEventListener('change', () => patchItem(item, { checked: cb.checked ? 1 : 0 }));
  return el('div', { class: `shop-item ${item.checked ? 'checked' : ''} ${item.at_home ? 'home' : ''}` },
    el('label', { class: 'main' }, cb,
      el('span', {}, el('span', { class: 'name' }, item.name), item.amount_text ? el('span', { class: 'amt' }, item.amount_text) : null,
        item.is_manual ? el('span', { class: 'badge', style: { marginLeft: '6px' } }, '手動') : null)),
    el('button', {
      type: 'button', class: `btn-sm home-btn ${item.at_home ? 'on' : ''}`, 'aria-pressed': String(!!item.at_home),
      onclick: () => patchItem(item, { at_home: item.at_home ? 0 : 1 }),
    }, item.at_home ? '家にある✓' : '家にある'),
    el('button', { type: 'button', class: 'btn-ghost btn-sm', 'aria-label': `${item.name}の詳細`, onclick: () => sourcesSheet(item) }, 'ⓘ'));
}

function render() {
  if (!list) return;
  const items = list.items;
  const total = items.length;
  const done = items.filter((i) => i.checked || i.at_home).length;
  progress.firstChild.style.width = total ? `${Math.round((done / total) * 100)}%` : '0%';
  progressText.textContent = `${done} / ${total} 完了`;

  clear(itemsBox);
  if (!total) {
    itemsBox.append(el('div', { class: 'empty' }, 'この期間の「予定」の献立に材料がありません。献立を登録してから「献立の変更を反映」を押すか、下から手動で追加できます。'));
    return;
  }
  const groups = new Map();
  for (const it of items) {
    if (hideDone && (it.checked || it.at_home)) continue;
    if (!groups.has(it.category)) groups.set(it.category, []);
    groups.get(it.category).push(it);
  }
  const cats = [...groups.keys()].sort((a, b) => catOrder(a) - catOrder(b));
  for (const c of cats) {
    // 未チェックを上に
    const arr = groups.get(c).sort((a, b) => (a.checked + a.at_home) - (b.checked + b.at_home) || a.position - b.position);
    itemsBox.append(el('section', { class: 'shop-cat' }, el('h3', {}, c), el('div', {}, arr.map(itemRow))));
  }
  if (!cats.length) itemsBox.append(el('div', { class: 'empty' }, '🎉 全部そろいました'));
}

async function regenerate(confirmFlag = false) {
  try {
    const res = await api(`/shopping-lists/${id}/regenerate`, { method: 'POST', body: { confirm: confirmFlag } });
    if (res.needs_confirm) {
      const ok = await confirmSheet('消える項目があります',
        el('div', {}, el('p', {}, res.message),
          el('ul', {}, res.removed.map((r) => el('li', {}, r.name, el('span', { class: 'muted small' }, r.checked ? '（チェック済み）' : '（家にある）'))))),
        '反映する');
      if (ok) return regenerate(true);
      return;
    }
    toast(`献立の変更を反映しました（追加 ${res.added} / 更新 ${res.updated} / 削除 ${res.removed}）`);
    await load();
  } catch (e) { showError(e); }
}

function addForm() {
  const name = el('input', { type: 'text', placeholder: '品名（例: 牛乳）', maxlength: 100, enterkeyhint: 'done' });
  const amount = el('input', { type: 'text', placeholder: '分量', maxlength: 50, style: { width: '96px' } });
  const cat = el('select', { style: { width: '120px' } }, CATEGORIES.map((c) => el('option', { value: c, selected: c === 'その他' }, c)));
  const submit = async () => {
    if (!name.value.trim()) { name.focus(); return; }
    try {
      await api(`/shopping-lists/${id}/items`, { method: 'POST', body: { name: name.value.trim(), amount_text: amount.value.trim(), category: cat.value } });
      name.value = ''; amount.value = '';
      await load();
      name.focus();
    } catch (e) { showError(e); }
  };
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  return el('section', { class: 'card stack' },
    el('h3', {}, '＋ 手動で追加（レシピ外の買い物）'),
    el('div', { class: 'row nowrap' }, el('div', { class: 'grow' }, name), amount),
    el('div', { class: 'row nowrap' }, cat, el('button', { class: 'btn-primary grow', onclick: submit }, '追加')));
}

async function load() {
  list = await api(`/shopping-lists/${id}`);
  setTitle(`${fmtDate(list.start_date, { withDow: false })}〜${fmtDate(list.end_date, { withDow: false })} の買い物`);
  render();
}

(async () => {
  if (!id) { clear(main).append(el('div', { class: 'notice err' }, 'リストが指定されていません。')); return; }
  clear(main).append(
    el('div', { class: 'stack' },
      el('div', { class: 'row' }, el('div', { class: 'grow' }, progress), progressText),
      el('div', { class: 'row' },
        hideBtn,
        el('button', { class: 'btn-sm', 'aria-label': '最新の状態に更新', onclick: () => load().then(() => toast('最新の状態にしました')).catch(showError) }, '↻ 更新'),
        el('div', { class: 'grow' }),
        el('button', {
          class: 'btn-sm', onclick: async () => {
            const text = await api(`/shopping-lists/${id}/text`);
            toast((await copyText(text)) ? 'コピーしました。LINE などに貼り付けできます。' : 'コピーできませんでした', { error: false });
          },
        }, '📋 テキストでコピー'),
        el('button', { class: 'btn-sm', onclick: () => regenerate(false) }, '🔄 献立の変更を反映'))),
    itemsBox,
    el('div', { style: { height: '14px' } }),
    addForm(),
    el('button', {
      class: 'btn-ghost btn-danger btn-block', style: { marginTop: '14px' }, onclick: async () => {
        if (!(await confirmSheet('リストを削除', 'この買い物リストを履歴から削除します。', '削除する', { danger: true }))) return;
        try { await api(`/shopping-lists/${id}`, { method: 'DELETE' }); location.href = '/shopping'; } catch (e) { showError(e); }
      },
    }, 'このリストを削除'));
  try {
    await load();
    if (qs('regen') === '1') {
      history.replaceState(null, '', `/list?id=${id}`);
      await regenerate(false);
    }
  } catch (e) { clear(itemsBox).append(el('div', { class: 'notice err' }, e.message)); }
})();

// 他の端末でのチェックを、画面に戻った時に反映（ポーリングはしない）
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && list) load().catch(showError); });
