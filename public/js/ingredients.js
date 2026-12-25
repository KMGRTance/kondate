import { api, el, clear, shell, showError, toast, sheet, confirmSheet, CATEGORIES, ApiError } from './core.js';

const { main } = shell({ title: '材料辞書', tab: 'settings', back: '/settings' });

let items = [];
const search = el('input', { type: 'search', placeholder: '材料名・別名で絞り込み' });
const box = el('div');
search.addEventListener('input', render);

function flagsText(i) {
  return [i.is_seasoning ? '調味料扱い' : null, i.is_staple ? '主食扱い' : null, i.is_excluded ? 'リストに出さない' : null].filter(Boolean);
}

function editSheet(item) {
  const isNew = !item;
  const name = el('input', { type: 'text', value: item?.name || '', maxlength: 100 });
  const cat = el('select', {}, CATEGORIES.map((c) => el('option', { value: c, selected: (item?.category || 'その他') === c }, c)));
  const seasoning = el('input', { type: 'checkbox', checked: !!item?.is_seasoning });
  const staple = el('input', { type: 'checkbox', checked: !!item?.is_staple });
  const excluded = el('input', { type: 'checkbox', checked: !!item?.is_excluded });
  const aliasBox = el('div', { class: 'chips' });
  const aliasInput = el('input', { type: 'text', placeholder: '別名（例: しょうゆ）', maxlength: 100 });
  const mergeSel = el('select', {},
    el('option', { value: '' }, '統合する材料を選ぶ…'),
    items.filter((x) => x.id !== item?.id).map((x) => el('option', { value: x.id }, `${x.name}（${x.category}）`)));

  const renderAliases = () => {
    clear(aliasBox);
    (item?.aliases || []).forEach((a) => aliasBox.append(el('span', { class: 'chip' }, a,
      el('button', {
        class: 'btn-ghost btn-sm', style: { minHeight: '24px', padding: '0 4px' }, 'aria-label': `${a}を削除`,
        onclick: async () => {
          try {
            await api(`/ingredients/${item.id}/aliases/${encodeURIComponent(a)}`, { method: 'DELETE' });
            item.aliases = item.aliases.filter((x) => x !== a);
            renderAliases();
          } catch (e) { showError(e); }
        },
      }, '✕'))));
    if (!item?.aliases?.length) aliasBox.append(el('span', { class: 'muted small' }, '別名はまだありません'));
  };

  const close = sheet(isNew ? '材料を追加' : `材料: ${item.name}`, el('div', { class: 'stack' },
    el('label', { class: 'field' }, el('span', {}, '代表名（買い物リストに出る名前）'), name),
    el('label', { class: 'field' }, el('span', {}, 'カテゴリ'), cat),
    el('label', { class: 'row' }, seasoning, '調味料扱い（買い物リストで名前だけ表示）'),
    el('label', { class: 'row' }, staple, '主食扱い（米など。名前だけ表示）'),
    el('label', { class: 'row' }, excluded, '買い物リストに出さない（水など）'),
    el('button', {
      class: 'btn-primary btn-block', onclick: async () => {
        const body = { name: name.value.trim(), category: cat.value, is_seasoning: seasoning.checked, is_staple: staple.checked, is_excluded: excluded.checked };
        try {
          if (isNew) await api('/ingredients', { method: 'POST', body });
          else await api(`/ingredients/${item.id}`, { method: 'PUT', body });
          close(); toast('保存しました'); load();
        } catch (e) { showError(e); }
      },
    }, '保存'),
    !isNew ? el('div', { class: 'stack' },
      el('h3', {}, '別名（表記ゆれ）'),
      el('div', { class: 'muted small' }, 'ここに登録した名前は、買い物リストで代表名にまとめられます。'),
      aliasBox,
      el('div', { class: 'row nowrap' }, el('div', { class: 'grow' }, aliasInput),
        el('button', {
          onclick: async () => {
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
          },
        }, '追加'))) : null,
    !isNew ? el('div', { class: 'stack' },
      el('h3', {}, '統合'),
      el('div', { class: 'muted small' }, '同じ材料が別々に登録されている場合、選んだ材料をこの材料にまとめます（選んだ材料の名前は別名になります）。'),
      el('div', { class: 'row nowrap' }, el('div', { class: 'grow' }, mergeSel),
        el('button', {
          onclick: async () => {
            const fromId = Number(mergeSel.value);
            if (!fromId) return;
            const from = items.find((x) => x.id === fromId);
            if (await confirmSheet('統合', `「${from.name}」を「${item.name}」に統合します。元に戻せません。`, '統合する')) await merge(fromId);
          },
        }, '統合'))) : null,
    !isNew ? el('button', {
      class: 'btn-ghost btn-danger btn-block', onclick: async () => {
        if (!(await confirmSheet('材料を削除', `「${item.name}」を辞書から削除します。`, '削除する', { danger: true }))) return;
        try { await api(`/ingredients/${item.id}`, { method: 'DELETE' }); close(); load(); } catch (e) { showError(e); }
      },
    }, 'この材料を削除') : null));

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
    box.append(el('div', { class: 'section-title' }, el('h3', {}, `${c}（${arr.length}）`)),
      el('div', { class: 'card', style: { padding: '0 12px' } },
        arr.map((i) => el('button', {
          type: 'button', class: 'btn-ghost btn-block', style: { justifyContent: 'flex-start', textAlign: 'left', borderBottom: '1px solid var(--line)', borderRadius: 0 },
          onclick: () => editSheet(i),
        }, el('span', { class: 'grow' }, el('strong', {}, i.name),
          i.aliases.length ? el('div', { class: 'muted small' }, `別名: ${i.aliases.slice(0, 6).join('、')}${i.aliases.length > 6 ? ' …' : ''}`) : null),
        el('span', { class: 'chips' }, flagsText(i).map((t) => el('span', { class: 'badge' }, t)),
          i.recipe_count ? el('span', { class: 'badge' }, `${i.recipe_count}件`) : null)))));
  }
  if (!box.children.length) box.append(el('div', { class: 'empty' }, '該当する材料がありません。'));
}

async function load() {
  try {
    ({ items } = await api('/ingredients'));
    render();
  } catch (e) { showError(e); }
}

clear(main).append(
  el('div', { class: 'stack' },
    el('div', { class: 'muted small' }, '買い物リストの名寄せ（表記ゆれ）と、カテゴリ・表示ルールを管理します。レシピ保存時に知らない材料は自動で追加されます。'),
    el('div', { class: 'row nowrap' }, el('div', { class: 'grow' }, search), el('button', { class: 'btn-primary', onclick: () => editSheet(null) }, '＋ 追加'))),
  box);
load();
