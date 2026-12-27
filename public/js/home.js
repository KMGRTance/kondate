import { api, el, clear, shell, showError, section, cell, notice, icon, SLOTS, STATUS_LABEL, fmtDate } from './core.js';

const { main } = shell({ title: 'ホーム', tab: 'home' });

function mealEntry(m) {
  const title = m.recipe_title || m.free_text || '（削除されたレシピ）';
  const inner = [
    el('span', { class: 't' }, title),
    m.status === 'cooked' ? el('span', { class: 'st' }, icon('checkFill'), STATUS_LABEL.cooked) : null,
    m.status === 'skipped' ? el('span', { class: 'badge' }, STATUS_LABEL.skipped) : null,
    m.recipe_id ? icon('chevron', 'chev') : null,
  ];
  return m.recipe_id
    ? el('a', { class: `entry ${m.status}`, href: `/recipe?id=${m.recipe_id}&servings=${m.servings}` }, inner)
    : el('div', { class: `entry ${m.status}`, style: { cursor: 'default' } }, inner);
}

function daySection(label, date, meals) {
  const items = meals.filter((m) => m.date === date);
  return section({
    title: [label, el('span', { class: 'muted' }, fmtDate(date))],
    trailing: el('a', { class: 'btn plain', href: `/plan?date=${date}`, 'aria-label': `${label}の献立を編集` }, '編集'),
  }, SLOTS.map((s) => {
    const list = items.filter((m) => m.slot === s.key);
    return el('div', { class: 'cell slot' },
      el('div', { class: 'slot-label' }, s.label),
      el('div', { class: 'slot-items' }, list.length ? list.map(mealEntry) : el('div', { class: 'entry none' }, '未定')));
  }));
}

function shoppingSection(l) {
  const total = l?.item_count || 0;
  return section({ title: '買い物' },
    l ? el('a', { class: 'cell', href: `/list?id=${l.id}` },
      el('span', { class: 'grow' },
        el('span', { class: 't' }, `${fmtDate(l.start_date, { withDow: false })}〜${fmtDate(l.end_date, { withDow: false })} の買い物リスト`),
        el('span', { class: 's' }, `${l.done_count} / ${total} 完了`),
        el('div', { class: 'progress', style: { marginTop: '8px' } }, el('div', { style: { width: total ? `${Math.round((l.done_count / total) * 100)}%` : '0%' } }))),
      icon('chevron', 'chev')) : el('div', { class: 'cell muted' }, 'まだ買い物リストがありません。'),
    cell({ ico: 'cart', title: '買い物リストを作る', href: '/shopping' }));
}

async function load() {
  try {
    const data = await api('/home');
    clear(main).append(
      daySection('今日', data.today, data.meals),
      daySection('明日', data.tomorrow, data.meals),
      shoppingSection(data.latest_list),
      section({ title: 'レシピ' }, cell({ ico: 'plus', title: 'レシピを追加', href: '/recipe-edit' })),
    );
  } catch (e) {
    clear(main).append(notice('err', e.message));
    console.error(e);
  }
}

load();
// 他の端末で更新されたものを、画面に戻ったときに反映（ポーリングはしない）
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(); });
