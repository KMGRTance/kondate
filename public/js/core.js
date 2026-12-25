// 共通ユーティリティ（ビルド不要の ES Modules）

export const TZ = 'Asia/Tokyo';
export const SLOTS = [
  { key: 'breakfast', label: '朝' },
  { key: 'lunch', label: '昼' },
  { key: 'dinner', label: '夜' },
];
export const SLOT_LABEL = Object.fromEntries(SLOTS.map((s) => [s.key, s.label]));
export const STATUS_LABEL = { planned: '予定', cooked: '作った', skipped: 'スキップ' };
export const CATEGORIES = ['野菜', '肉・魚', '卵・乳製品', '乾物・缶詰', '調味料', '主食', 'その他'];
const DOW = ['日', '月', '火', '水', '木', '金', '土'];

// ---------- API ----------
export class ApiError extends Error {
  constructor(message, status, body) { super(message); this.status = status; this.body = body; }
}

export async function api(path, { method = 'GET', body, raw = false } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body !== undefined ? { 'content-type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError('通信できませんでした。電波の良い所でもう一度お試しください。', 0);
  }
  if (raw && res.ok) return res;
  const ct = res.headers.get('content-type') || '';
  // Access のログイン画面（HTML）が返ってきた = セッション切れ
  if (!ct.includes('application/json') && !ct.startsWith('text/plain')) {
    if (res.redirected || ct.includes('text/html')) {
      throw new ApiError('ログインの有効期限が切れました。ページを再読み込みしてください。', 401);
    }
  }
  const data = ct.includes('application/json') ? await res.json().catch(() => ({})) : await res.text();
  if (!res.ok) {
    throw new ApiError((data && data.error) || `エラーが発生しました（${res.status}）`, res.status, data);
  }
  return data;
}

// ---------- DOM ----------
/** el('div', { class: 'x', onclick }, '子', el(...)) — テキストは必ず textContent で入れる（XSS 対策） */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k === 'class') node.className = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k in node && typeof v !== 'string') node[k] = v;
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

export const $ = (sel, root = document) => root.querySelector(sel);

export function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); return node; }

/** http/https 以外の URL は使わない */
export function safeUrl(u) {
  try { const x = new URL(u); return x.protocol === 'http:' || x.protocol === 'https:' ? x.toString() : null; } catch { return null; }
}

export function thumb(url, emoji = '🍳', cls = 'thumb') {
  const safe = url && safeUrl(url);
  if (!safe) return el('div', { class: cls, 'aria-hidden': 'true' }, emoji);
  const img = el('img', { class: cls, src: safe, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
  img.addEventListener('error', () => img.replaceWith(el('div', { class: cls, 'aria-hidden': 'true' }, emoji)));
  return img;
}

let toastTimer;
export function toast(message, { error = false, ms = 2600 } = {}) {
  document.querySelector('.toast')?.remove();
  const t = el('div', { class: `toast${error ? ' err' : ''}`, role: 'status' }, message);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), error ? Math.max(ms, 5000) : ms);
}

export function showError(e) {
  console.error(e);
  toast(e instanceof ApiError || e instanceof Error ? e.message : String(e), { error: true });
}

/** 下から出るシート。close() を返す。 */
export function sheet(title, content, { onClose } = {}) {
  const close = () => { backdrop.remove(); document.removeEventListener('keydown', onKey); onClose?.(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const body = el('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    el('div', { class: 'sheet-head' }, el('h2', {}, title), el('button', { class: 'btn-ghost btn-icon', 'aria-label': '閉じる', onclick: close }, '✕')),
    content);
  const backdrop = el('div', { class: 'sheet-backdrop', onclick: (e) => { if (e.target === backdrop) close(); } }, body);
  document.body.append(backdrop);
  document.addEventListener('keydown', onKey);
  return close;
}

export function confirmSheet(title, message, okLabel = 'OK', { danger = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); close(); } };
    const close = sheet(title, el('div', { class: 'stack' },
      typeof message === 'string' ? el('p', {}, message) : message,
      el('div', { class: 'row' },
        el('button', { class: 'grow', onclick: () => finish(false) }, 'キャンセル'),
        el('button', { class: `grow ${danger ? 'btn-danger' : 'btn-primary'}`, onclick: () => finish(true) }, okLabel))),
    { onClose: () => { if (!done) { done = true; resolve(false); } } });
  });
}

// ---------- 画面の枠（上部バー＋下部タブ） ----------
const TABS = [
  { href: '/', key: 'home', ico: '🏠', label: 'ホーム' },
  { href: '/plan', key: 'plan', ico: '📅', label: '献立' },
  { href: '/recipes', key: 'recipes', ico: '📖', label: 'レシピ' },
  { href: '/shopping', key: 'shopping', ico: '🛒', label: '買い物' },
  { href: '/settings', key: 'settings', ico: '⚙️', label: 'その他' },
];

export function shell({ title, tab, back, actions = [] }) {
  const top = el('header', { class: 'topbar' },
    back ? el('a', { class: 'btn btn-ghost btn-icon', href: back, 'aria-label': '戻る' }, '‹') : null,
    el('h1', {}, title),
    ...actions);
  const main = el('main', { id: 'main' }, el('div', { class: 'loading' }, '読み込み中…'));
  const nav = el('nav', { class: 'tabbar', 'aria-label': 'メインメニュー' },
    TABS.map((t) => el('a', { href: t.href, class: t.key === tab ? 'active' : '', 'aria-current': t.key === tab ? 'page' : null },
      el('span', { class: 'ico', 'aria-hidden': 'true' }, t.ico), t.label)));
  document.body.prepend(top, main, nav);
  document.title = `${title} | こんだて`;
  return { main, setTitle: (t) => { top.querySelector('h1').textContent = t; document.title = `${t} | こんだて`; } };
}

// ---------- 日付（すべて Asia/Tokyo） ----------
export function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
export function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function dow(date) { return new Date(`${date}T00:00:00Z`).getUTCDay(); }
export function weekStart(date) { return addDays(date, -dow(date)); } // 日曜始まり
export function fmtDate(date, { withDow = true } = {}) {
  const [, m, d] = date.split('-').map(Number);
  return withDow ? `${m}/${d}（${DOW[dow(date)]}）` : `${m}/${d}`;
}
export function dowLabel(date) { return DOW[dow(date)]; }
export function relDay(date) {
  const t = today();
  if (date === t) return '今日';
  if (date === addDays(t, 1)) return '明日';
  if (date === addDays(t, -1)) return '昨日';
  return '';
}

export function qs(name) { return new URLSearchParams(location.search).get(name); }

// ---------- 分量の換算表示 ----------
const PREFIX = ['大さじ', '小さじ', 'カップ'];
export function fmtNum(n) { return String(Math.round(n * 100) / 100); }
export function fmtAmount(q, qMax, unit) {
  if (q == null) return '';
  const num = qMax != null && qMax !== q ? `${fmtNum(q)}〜${fmtNum(qMax)}` : fmtNum(q);
  return PREFIX.includes(unit) ? `${unit}${num}` : `${num}${unit || ''}`;
}
/** 材料1行を倍率 factor で換算した表示。数値化できない分量は元の表記のまま。 */
export function scaledAmount(ing, factor) {
  if (ing.quantity == null || factor === 1) return ing.amount_text || '';
  return fmtAmount(ing.quantity * factor, ing.quantity_max != null ? ing.quantity_max * factor : null, ing.unit);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 古い iOS 向けのフォールバック
    const ta = el('textarea', { style: { position: 'fixed', top: '-1000px' } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}
