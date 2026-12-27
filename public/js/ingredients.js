import { api, el, clear, shell, showError, toast, sheet, confirmSheet, section, cell, field, switchInput, switchCell, searchField, barButton, empty, icon, CATEGORIES, ApiError } from './core.js';

const { main } = shell({ title: '材料辞書', tab: 'settings', back: '/settings', actions: [barButton({ ico: 'plus', label: '材料を追加', onclick: () => editSheet(null) })] });

let items = [];
const search = el('input', { type: 'search', placeholder: '材料名・別名', 'aria-label': '材料名・別名で絞り込み' });
const box = el('div');
search.addEventListener('input', render);

function flagsText(i) {
  return [i.is_seasoning ? '調味料扱い' : null, i.is_staple ? '主食扱い' : null, i.is_excluded ? 'リストに出さない' : null].filter(Boolean);
}

function editSheet(item) {
  const isNew = !item;
  const name = el('input', { type: 'text', value: item?.name || '', maxlength: 100 });
  const cat = el('select', {}, CATEGORIES.map((c) => el('option', { value: c, selected: (item?.category || 'その他') === c }, c)));
  const seasoning = switchInput({ checked: !!item?.is_seasoning });
  const staple = switchInput({ checked: !!item?.is_staple });
  const excluded = switchInput({ checked: !!item?.is_excluded });
  const aliasBox = el('div', { class: 'chips' });
  const aliasInput = el('input', { type: 'text', placeholder: '例: しょうゆ', maxlength: 100 });
  const mergeSel = el('select', {},
    el('option', { value: '' }, '選択してください'),
    items.filter((x) => x.id !== item?.id).map((x) => el('option', { value: x.id }, `${x.name}（${x.category}）`)));

  const renderAliases = () => {
    clear(aliasBox);
    (item?.aliases || []).forEach((a) => aliasBox.append(el('button', {
      type: 'button', class: 'chip', 'aria-label': `別名「${a}」を削除`,
      onclick: async () => {
        try {
          await api(`/ingredients/${item.id}/aliases/${encodeURIComponent(a)}`, { method: 'DELETE' });
          item.aliases = item.aliases.filter((x) => x !== a);
          renderAliases();
        } catch (e) { showError(e); }
      },
    }, a, icon('close'))));
    if (!item?.aliases?.length) aliasBox.append(el('span', { class: 'muted small' }, '別名はまだありません'));
  };

  const save = async () => {
    const body = { name: name.value.trim(), category: cat.value, is_seasoning: seasoning.checked, is_staple: staple.checked, is_excluded: excluded.checked };
    try {
      if (isNew) await api('/ingredients', { method: 'POST', body });
      else await api(`/ingredients/${item.id}`, { method: 'PUT', body });
      close(); toast('保存しました'); load();
    } catch (e) { showError(e); }
  };
  const addAlias = async () => {
    const alias = aliasInput.value.trim();
    if (!alias) return;
    try {
      await api(`/ingredients/${item.id}/aliases`, { method: 'POST', body: { alias } });
      item.aliases = [...(item.aliases || []), alias].sort();
      aliasInput.value = '';
      renderAliases();
    } catch (e) {
      if (e instanceof ApiError && e.body?.other_id) {
        const other = items.find((x) => x.id === e.body.other_id);
        if (other && await confirmSheet('統合しますか？', `「${other.name}」は別の材料として登録されています。「${item.name}」に統合しますか？（${other.name} を使っているレシピも ${item.name} として集計されます）`, '統合する')) {
          await merge(other.id);
        }
      } else showError(e);
    }
  };
  const mergeSelected = async () => {
    const fromId = Number(mergeSel.value);
    if (!fromId) return;
    const from = items.find((x) => x.id === fromId);
    if (await confirmSheet('統合しますか？', `「${from.name}」を「${item.name}」に統合します。元に戻せません。`, '統合する')) await merge(fromId);
  };
  const remove = async () => {
    if (!(await confirmSheet('材料を削除しますか？', `「${item.name}」を辞書から削除します。`, '材料を削除', { danger: true }))) return;
    try { await api(`/ingredients/${item.id}`, { method: 'DELETE' }); close(); load(); } catch (e) { showError(e); }
  };

  const close = sheet(isNew ? '材料を追加' : item.name, el('div', {},
    section({ footer: '代表名は、買い物リストに出る名前です。' }, field('代表名', name), field('カテゴリ', cat)),
    section({ title: '買い物リストでの表示' },
      switchCell('調味料扱い', seasoning, { sub: '名前だけを表示' }),
      switchCell('主食扱い', staple, { sub: '米など。名前だけを表示' }),
      switchCell('リストに出さない', excluded, { sub: '水など' })),
    // 別名と統合はその場で反映されるので、「保存していない変更」には数えない
    !isNew ? el('div', { oninput: (e) => e.stopPropagation() },
      section({ title: '別名（表記ゆれ）', footer: 'ここに登録した名前は、買い物リストで代表名にまとめられます。別名をタップすると削除します。' },
        el('div', { class: 'cell' }, aliasBox),
        field('別名', aliasInput),
        el('button', { type: 'button', class: 'cell action center', onclick: addAlias }, '別名を追加')),
      section({ title: '統合', footer: '同じ材料が別々に登録されている場合、選んだ材料をこの材料にまとめます（選んだ材料の名前は別名になります）。' },
        field('まとめる材料', mergeSel),
        el('button', { type: 'button', class: 'cell action center', onclick: mergeSelected }, '統合')),
      section({}, el('button', { type: 'button', class: 'cell destructive center', onclick: remove }, 'この材料を削除'))) : null),
  { done: { label: '保存', onclick: save } });

  async function merge(fromId) {
    try {
      await api(`/ingredients/${item.id}/merge`, { method: 'POST', body: { from_id: fromId } });
      close(); toast('統合しました'); load();
    } catch (e) { showError(e); }
  }
  renderAliases();
}

function render() {
  const q = search.value.trim().toLowerCase();
  const filtered = q ? items.filter((i) => i.name.toLowerCase().includes(q) || i.aliases.some((a) => a.toLowerCase().includes(q))) : items;
  clear(box);
  for (const c of CATEGORIES) {
    const arr = filtered.filter((i) => i.category === c);
    if (!arr.length) continue;
    box.append(section({ title: [c, el('span', { class: 'muted' }, arr.length)] }, arr.map((i) => cell({
      title: i.name,
      sub: [i.aliases.length ? `別名: ${i.aliases.slice(0, 6).join('、')}${i.aliases.length > 6 ? ' …' : ''}` : null, flagsText(i).join('・') || null].filter(Boolean).join(' / ') || null,
      value: i.recipe_count ? `${i.recipe_count}件` : null,
      chevron: true,
      onclick: () => editSheet(i),
    }))));
  }
  if (!box.children.length) box.append(empty('search', '該当する材料がありません。'));
}

async function load() {
  try {
    ({ items } = await api('/ingredients'));
    render();
  } catch (e) { showError(e); }
}

clear(main).append(
  searchField(search),
  el('p', { class: 'sec-foot' }, 'レシピ保存時に、知らない材料は自動で追加されます。'),
  box);
load();
