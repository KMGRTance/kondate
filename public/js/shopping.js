import { api, el, clear, shell, showError, actionSheet, section, cell, field, empty, qs, today, addDays, fmtDate, ApiError } from './core.js';

const { main } = shell({ title: '買い物', tab: 'shopping' });

const startInput = el('input', { type: 'date', value: qs('start') || today() });
const endInput = el('input', { type: 'date', value: qs('end') || addDays(qs('start') || today(), 6) });
const createBtn = el('button', { type: 'button', class: 'btn prominent large btn-block' }, '買い物リストを作る');
const historyBox = el('div');

startInput.addEventListener('change', () => {
  if (endInput.value < startInput.value) endInput.value = addDays(startInput.value, 6);
});

async function chooseExisting(existingId) {
  const choice = await actionSheet('同じ期間のリストがあります',
    '最新の献立で更新しても、チェック済み・手動で追加した項目・「家にある」はそのまま引き継がれます。', [
      { label: '既存のリストを更新', value: 'update', role: 'primary' },
      { label: '更新せずに開く', value: 'open' },
      { label: '新しいリストを作る', value: 'new' },
    ]);
  return { choice, existingId };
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
    if (!items.length) { historyBox.append(empty('cart', 'まだ買い物リストはありません。')); return; }
    historyBox.append(section({ title: '履歴' }, items.map((l) => cell({
      href: `/list?id=${l.id}`,
      title: `${fmtDate(l.start_date)}〜${fmtDate(l.end_date)}`,
      sub: `${l.done_count ?? 0} / ${l.item_count} 完了・作成 ${new Date(l.created_at).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`,
    }))));
  } catch (e) { showError(e); }
}

clear(main).append(
  section({ title: '期間を選んで作る', footer: 'この期間の「予定」の献立から、必要な材料をまとめます。調味料と米は名前だけ、水は出ません。' },
    field('開始日', startInput), field('終了日', endInput)),
  createBtn,
  historyBox,
);
loadHistory();
