import { api, el, clear, shell, showError, SLOTS, STATUS_LABEL, fmtDate } from './core.js';

const { main } = shell({ title: 'こんだて', tab: 'home' });

function dayCard(label, date, meals) {
  const items = meals.filter((m) => m.date === date);
  return el('section', { class: 'card' },
    el('div', { class: 'row', style: { marginBottom: '6px' } },
      el('h2', { class: 'grow' }, `${label} `, el('span', { class: 'muted small' }, fmtDate(date))),
      el('a', { class: 'btn btn-sm', href: `/plan?date=${date}` }, '献立を編集')),
    ...SLOTS.map((s) => {
      const list = items.filter((m) => m.slot === s.key);
      return el('div', { class: 'slot' },
        el('div', { class: 'slot-label' }, s.label),
        el('div', { class: 'slot-items' },
          list.length === 0 ? el('span', { class: 'muted small', style: { paddingTop: '6px' } }, '—') : list.map((m) => {
            const title = m.recipe_title || m.free_text || '（削除されたレシピ）';
            const inner = [
              el('span', { class: 't' }, title),
              m.status !== 'planned' ? el('span', { class: 'badge' }, STATUS_LABEL[m.status]) : null,
            ];
            return m.recipe_id
              ? el('a', { class: `entry ${m.status}`, href: `/recipe?id=${m.recipe_id}&servings=${m.servings}`, style: { textDecoration: 'none', color: 'inherit' } }, inner)
              : el('div', { class: `entry free ${m.status}` }, inner);
          })));
    }));
}

async function load() {
  try {
    const data = await api('/home');
    clear(main);
    main.append(
      dayCard('今日', data.today, data.meals),
      dayCard('明日', data.tomorrow, data.meals),
      el('div', { class: 'section-title' }, el('h2', {}, '買い物')),
      data.latest_list
        ? el('a', { class: 'card', href: `/list?id=${data.latest_list.id}`, style: { display: 'block', textDecoration: 'none', color: 'inherit' } },
          el('div', { class: 'row' },
            el('div', { class: 'grow' },
              el('div', { style: { fontWeight: 600 } }, `🛒 ${fmtDate(data.latest_list.start_date, { withDow: false })}〜${fmtDate(data.latest_list.end_date, { withDow: false })} の買い物リスト`),
              el('div', { class: 'muted small' }, `${data.latest_list.done_count} / ${data.latest_list.item_count} 完了`)),
            el('span', { class: 'muted' }, '›')))
        : el('div', { class: 'card muted' }, 'まだ買い物リストがありません。'),
      el('div', { class: 'row', style: { marginTop: '10px' } },
        el('a', { class: 'btn grow', href: '/shopping' }, '🛒 買い物リストを作る'),
        el('a', { class: 'btn grow', href: '/recipe-edit' }, '＋ レシピを追加')),
    );
  } catch (e) {
    clear(main).append(el('div', { class: 'notice err' }, e.message));
    showError(e);
  }
}

load();
// 他の端末で更新されたものを、画面に戻ったときに反映（ポーリングはしない）
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(); });
