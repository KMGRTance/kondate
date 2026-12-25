import { api, el, clear, shell, showError, sheet, qs, today, addDays, fmtDate, ApiError } from './core.js';

const { main } = shell({ title: '買い物リスト', tab: 'shopping' });

const startInput = el('input', { type: 'date', value: qs('start') || today() });
const endInput = el('input', { type: 'date', value: qs('end') || addDays(qs('start') || today(), 6) });
const createBtn = el('button', { class: 'btn-primary btn-block' }, '🛒 買い物リストを作る');
const historyBox = el('div');

startInput.addEventListener('change', () => {
  if (endInput.value < startInput.value) endInput.value = addDays(startInput.value, 6);
});

function chooseExisting(existingId) {
  return new Promise((resolve) => {
    let done = false;
    const pick = (v) => { done = true; resolve(v); close(); };
    const close = sheet('同じ期間のリストがあります', el('div', { class: 'stack' },
      el('p', {}, 'この期間の買い物リストは既に作られています。既存のリストを最新の献立で更新すると、チェック済み・手動で追加した項目・「家にある」はそのまま引き継がれます。'),
      el('button', { class: 'btn-primary btn-block', onclick: () => pick('update') }, '既存のリストを更新する（おすすめ）'),
      el('button', { class: 'btn-block', onclick: () => pick('open') }, '更新せずに既存のリストを開く'),
      el('button', { class: 'btn-block', onclick: () => pick('new') }, '別のリストとして新しく作る')),
    { onClose: () => { if (!done) resolve(null); } });
  }).then((choice) => ({ choice, existingId }));
}

createBtn.addEventListener('click', async () => {
  createBtn.disabled = true;
  const body = { start_date: startInput.value, end_date: endInput.value };
  try {
    const res = await api('/shopping-lists', { method: 'POST', body });
    location.href = `/list?id=${res.id}`;
  } catch (e) {
    if (e instanceof ApiError && e.status === 409 && e.body?.existing_id) {
      const { choice, existingId } = await chooseExisting(e.body.existing_id);
      if (choice === 'update') location.href = `/list?id=${existingId}&regen=1`;
      else if (choice === 'open') location.href = `/list?id=${existingId}`;
      else if (choice === 'new') {
        try {
          const res = await api('/shopping-lists', { method: 'POST', body: { ...body, force_new: true } });
          location.href = `/list?id=${res.id}`;
        } catch (e2) { showError(e2); }
      }
    } else showError(e);
  } finally {
    createBtn.disabled = false;
  }
});

async function loadHistory() {
  try {
    const { items } = await api('/shopping-lists');
    clear(historyBox);
    if (!items.length) { historyBox.append(el('div', { class: 'empty' }, 'まだ買い物リストはありません。')); return; }
    items.forEach((l) => historyBox.append(el('a', { class: 'card', href: `/list?id=${l.id}`, style: { display: 'block', textDecoration: 'none', color: 'inherit' } },
      el('div', { class: 'row nowrap' },
        el('div', { class: 'grow' },
          el('div', { style: { fontWeight: 600 } }, `${fmtDate(l.start_date)} 〜 ${fmtDate(l.end_date)}`),
          el('div', { class: 'muted small' }, `${l.done_count ?? 0} / ${l.item_count} 完了 · 作成 ${new Date(l.created_at).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`)),
        el('span', { class: 'muted' }, '›')))));
  } catch (e) { showError(e); }
}

clear(main).append(
  el('section', { class: 'card stack' },
    el('h2', {}, '期間を選んで作る'),
    el('div', { class: 'muted small' }, 'この期間の「予定」の献立から、必要な材料をまとめます。調味料と米は名前だけ、水は出ません。'),
    el('div', { class: 'row nowrap' },
      el('label', { class: 'field grow' }, el('span', {}, '開始日'), startInput),
      el('label', { class: 'field grow' }, el('span', {}, '終了日'), endInput)),
    createBtn),
  el('div', { class: 'section-title' }, el('h2', {}, '履歴')),
  historyBox,
);
loadHistory();
