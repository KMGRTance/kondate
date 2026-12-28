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

// ---------- アイコン ----------
// SF Symbols は Web で使えないため、線の太さと角の丸みをそろえた自前の SVG を使う
const STROKE = {
  back: '<path d="M15 4.5 7.5 12l7.5 7.5"/>',
  chevron: '<path d="m8 4 8 8-8 8"/>',
  plus: '<path d="M12 4.5v15M4.5 12h15"/>',
  up: '<path d="m5 15 7-7 7 7"/>',
  down: '<path d="m5 9 7 7 7-7"/>',
  minus: '<path d="M4.5 12h15"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  check: '<path d="m5 13 4.5 4.5L19 7"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>',
  pencil: '<path d="M4 20l1-4.5L16.2 4.3a1.6 1.6 0 0 1 2.3 0l1.2 1.2a1.6 1.6 0 0 1 0 2.3L8.5 19z"/><path d="m14 6.5 3.5 3.5"/>',
  trash: '<path d="M4 6.5h16M9 6V4.2h6V6M6 6.5l.9 13a1.4 1.4 0 0 0 1.4 1.3h7.4a1.4 1.4 0 0 0 1.4-1.3l.9-13M10 10.5v6.5M14 10.5v6.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.1"/>',
  warning: '<path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4.5M12 17v.1"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2.5"/><path d="M16 8V5.5A2.5 2.5 0 0 0 13.500 3h-7A2.500 2.500 0 0 0 4 5.500v8A2.500 2.500 0 0 0 6.500 16H8"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.500-5.800M20 3.500v4.500h-4.500"/>',
  link: '<path d="M14 4h6v6M20 4l-9 9M18 13.500V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4.500"/>',
  download: '<path d="M12 3.500V15M7.500 10.800 12 15.300l4.500-4.500M4 16v2.500A2 2 0 0 0 6 20.500h12a2 2 0 0 0 2-2V16"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400"/>',
  star: '<path d="m12 3.200 2.700 5.600 6.100.8-4.500 4.200 1.100 6.100-5.400-3-5.400 3 1.100-6.100-4.500-4.200 6.100-.8z"/>',
  fork: '<path d="M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21v-7h-2.500V7c0-2.500 1-4 2.500-4z"/>',
  leaf: '<path d="M5 19C4 10 10 4.500 20 4.500 20.500 14.500 14.500 20 7 17.500M4 21c1.500-5 5-8.500 9.500-10.500"/>',
};
const FILL = {
  house: '<path d="M11.100 3.300a1.400 1.400 0 0 1 1.800 0l7.600 6.500a1.500 1.500 0 0 1 .5 1.100V19a2 2 0 0 1-2 2h-4v-5.500a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1V21H5a2 2 0 0 1-2-2v-8.100a1.500 1.500 0 0 1 .5-1.100z"/>',
  calendar: '<path fill-rule="evenodd" d="M7 2.500a1 1 0 0 1 1 1V4h8v-.5a1 1 0 1 1 2 0V4a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3v-.5a1 1 0 0 1 1-1zM5 9.500V18a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.500z"/><rect x="7" y="11.500" width="3" height="2.500" rx=".7"/><rect x="14" y="11.500" width="3" height="2.500" rx=".7"/><rect x="7" y="15.200" width="3" height="2.500" rx=".7"/>',
  book: '<path d="M11.200 6.300C9 4.700 6 4 3.200 4A1.200 1.200 0 0 0 2 5.200v11.600A1.200 1.200 0 0 0 3.200 18c3 0 5.800.6 8 2.200zM12.800 6.300C15 4.700 18 4 20.800 4A1.200 1.200 0 0 1 22 5.200v11.600a1.200 1.200 0 0 1-1.200 1.200c-3 0-5.800.6-8 2.200z"/>',
  cart: '<path d="M2 3a1 1 0 0 0 0 2h1.900l2.300 10.300A2.200 2.200 0 0 0 8.300 17H18a1 1 0 1 0 0-2H8.300l-.2-1h10a2 2 0 0 0 1.900-1.500l1.300-5A1.200 1.200 0 0 0 20.100 6H6.200l-.4-1.700A1.700 1.700 0 0 0 4.200 3z"/><circle cx="9" cy="20" r="1.700"/><circle cx="17" cy="20" r="1.700"/>',
  gear: '<g fill="none" stroke="currentColor"><circle cx="12" cy="12" r="5.800" stroke-width="5"/><circle cx="12" cy="12" r="9" stroke-width="3" stroke-dasharray="3.534 3.534"/></g>',
  starFill: STROKE.star,
  checkFill: '<path fill-rule="evenodd" d="M12 2.500a9.500 9.500 0 1 1 0 19 9.500 9.500 0 0 1 0-19zm5 6.800a1.100 1.100 0 0 0-1.700-1.500l-4.600 5.600-2.200-2.200a1.100 1.100 0 0 0-1.500 1.500l3 3a1.100 1.100 0 0 0 1.700 0z"/>',
  minusFill: '<path fill-rule="evenodd" d="M12 2.500a9.500 9.500 0 1 1 0 19 9.500 9.500 0 0 1 0-19zM7.500 10.900a1.100 1.100 0 0 0 0 2.200h9a1.100 1.100 0 0 0 0-2.200z"/>',
  more: '<circle cx="5" cy="12" r="1.900"/><circle cx="12" cy="12" r="1.900"/><circle cx="19" cy="12" r="1.900"/>',
};
// Google の Material Symbols Rounded（塗り、Apache License 2.0）。外部から読み込まず、必要な形だけを埋め込む
const MATERIAL = {
  folder: '<path d="M140-160q-24 0-42-18.5T80-220v-520q0-23 18-41.5t42-18.5h256q12 0 23.5 5t19.5 13l42 42h339q23 0 41.5 18.5T880-680v460q0 23-18.5 41.5T820-160H140Z"/>',
  palette: '<path d="M480-80q-82 0-155-31.5t-127.5-86Q143-252 111.5-325T80-480q0-84 32-157t87.5-127q55.5-54 130-85T489-880q79 0 150 26.5T763.5-780q53.5 47 85 111.5T880-527q0 108-63 170.5T650-294h-75q-18 0-31 14t-13 31q0 20 14.5 38t14.5 43q0 26-24.5 57T480-80ZM282-469q15-15 15-35t-15-35q-15-15-35-15t-35 15q-15 15-15 35t15 35q15 15 35 15t35-15Zm126-170q15-15 15-35t-15-35q-15-15-35-15t-35 15q-15 15-15 35t15 35q15 15 35 15t35-15Zm214 0q15-15 15-35t-15-35q-15-15-35-15t-35 15q-15 15-15 35t15 35q15 15 35 15t35-15Zm131 170q15-15 15-35t-15-35q-15-15-35-15t-35 15q-15 15-15 35t15 35q15 15 35 15t35-15Z"/>',
};
export function icon(name, cls = '') {
  const t = document.createElement('template');
  const attrs = FILL[name] || MATERIAL[name] ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
  t.innerHTML = `<svg class="ic ${cls}" viewBox="${MATERIAL[name] ? '0 -960 960 960' : '0 0 24 24'}" aria-hidden="true" ${attrs}>${MATERIAL[name] || FILL[name] || STROKE[name]}</svg>`; // 固定文字列のみ
  return t.content.firstChild;
}

/** フォルダの色を付けたフォルダアイコン */
export function folderIcon(color, cls = '') {
  const s = icon('folder', `folder-ic ${cls}`);
  s.style.color = color;
  return s;
}
/** タグの表示名。フォルダには色の点を付けて、通常タグと見分けられるようにする */
export function tagLabel(t) {
  return [t.kind === 'folder' ? el('span', { class: 'dot', style: { background: t.color || DEFAULT_FOLDER_COLOR } }) : null, t.name];
}
/** 全角・半角などの表記の違いを除いて名前を比べるためのキー */
export const nameKey = (s) => s.normalize('NFKC').replace(/\s+/g, ' ').trim();

/** レシピの画像の URL。アップロードした画像があれば、画像URLより優先する */
export const recipeImage = (r) => (r.uploaded_image_url ? new URL(r.uploaded_image_url, location.origin).href : safeUrl(r.image_url));

export function thumb(url, cls = '') {
  const empty = () => el('div', { class: `thumb ${cls}`, 'aria-hidden': 'true' }, icon('fork'));
  const safe = url && safeUrl(url);
  if (!safe) return empty();
  const img = el('img', { class: `thumb ${cls}`, src: safe, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
  img.addEventListener('error', () => img.replaceWith(empty()));
  return img;
}

// ---------- 部品 ----------
/** 見出し・グループ・補足からなるセクション */
export function section({ title, trailing, footer, cls = '' }, ...cells) {
  return el('section', { class: `sec ${cls}` },
    title || trailing ? el('div', { class: 'sec-head' }, el('h2', {}, title), trailing) : null,
    el('div', { class: 'group' }, ...cells),
    footer ? el('p', { class: 'sec-foot' }, footer) : null);
}

/** リストの1行。href なら画面遷移（右に ›）、onclick なら操作 */
export function cell({ ico, lead, title, sub, value, href, onclick, kind = '', chevron = !!href, attrs = {} }) {
  const tag = href ? 'a' : onclick ? 'button' : 'div';
  return el(tag, { class: `cell ${ico ? 'with-icon' : ''} ${kind}`, href, onclick, type: tag === 'button' ? 'button' : null, ...attrs },
    ico ? icon(ico) : null, lead,
    el('span', { class: 'grow' }, el('span', { class: 't' }, title), sub ? el('span', { class: 's' }, sub) : null),
    value != null ? el('span', { class: 'v' }, value) : null,
    chevron ? icon('chevron', 'chev') : null);
}

export function field(label, control, { stacked = false } = {}) {
  // ステッパーなど複合部品は label で包まない（ラベルを押すと最初のボタンが動いてしまうため）
  const native = control.matches('input, select, textarea');
  if (!native) control.setAttribute('aria-label', label);
  return el(native ? 'label' : 'div', { class: `cell field ${stacked ? 'stacked' : ''}` }, el('span', { class: 'lbl' }, label), control);
}

export function switchInput(attrs = {}) { return el('input', { type: 'checkbox', role: 'switch', class: 'switch', ...attrs }); }

export function switchCell(label, input, { sub, ico } = {}) {
  return el('label', { class: `cell ${ico ? 'with-icon' : ''}` }, ico ? icon(ico) : null,
    el('span', { class: 'grow' }, el('span', { class: 't' }, label), sub ? el('span', { class: 's' }, sub) : null), input);
}

export function searchField(input) { return el('label', { class: 'search' }, icon('search'), input); }

/** 人数などのステッパー。node.value で読み書きし、操作時は input イベントを出す */
export function stepper(value, { min = 1, max = 50, unit = '人分', name = '人数' } = {}) {
  const out = el('output', { 'aria-live': 'polite' });
  const btn = (ico, label, d) => el('button', { type: 'button', 'aria-label': `${name}を${label}`, onclick: () => { node.value = v + d; node.dispatchEvent(new Event('input', { bubbles: true })); } }, icon(ico));
  const dec = btn('minus', '減らす', -1);
  const inc = btn('plus', '増やす', 1);
  const node = el('div', { class: 'stepper', role: 'group' }, out, el('div', { class: 'ctl' }, dec, inc));
  let v;
  Object.defineProperty(node, 'value', {
    get: () => v,
    set: (n) => { v = Math.min(max, Math.max(min, Number(n) || min)); out.textContent = `${v}${unit}`; dec.disabled = v <= min; inc.disabled = v >= max; },
  });
  node.value = value;
  return node;
}

/** セグメンテッドコントロール。options: [[値, ラベル], ...] */
export function segmented(options, value, onchange, label) {
  const node = el('div', { class: 'seg', role: 'group', 'aria-label': label },
    options.map(([k, l]) => el('button', { type: 'button', dataset: { k }, onclick: () => { node.value = k; onchange?.(k); node.dispatchEvent(new Event('input', { bubbles: true })); } }, l)));
  let v;
  Object.defineProperty(node, 'value', {
    get: () => v,
    set: (k) => { v = k; [...node.children].forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.k === k))); },
  });
  node.value = value;
  return node;
}

export const DEFAULT_FOLDER_COLOR = '#a8a8a8';
const FOLDER_COLORS = [
  ['#e58a8a', '赤系'], ['#eda06f', 'オレンジ'], ['#e3bd63', '黄'], ['#8fc98f', '緑'], ['#7fb8dd', '青'],
  ['#b39ddb', '紫'], ['#e8a0bf', '桃'], ['#b08968', '茶'], ['#a8a8a8', '灰'], ['#5a5a5a', '黒'],
];
/** フォルダの色選び（プリセット＋カラーピッカー）。node.value で読み書きし、色が決まるたびに onpick(色) を呼ぶ */
export function colorPicker(value, onpick) {
  let v;
  const pick = (c) => { node.value = c; onpick?.(c); };
  const swatches = FOLDER_COLORS.map(([hex, label]) => el('button', {
    type: 'button', class: `swatch${hex === '#5a5a5a' ? ' dark' : ''}`, 'aria-label': label, dataset: { hex }, style: { background: hex },
    onclick: () => { pick(hex); node.dispatchEvent(new Event('input', { bubbles: true })); },
  }, icon('check')));
  const custom = el('input', { type: 'color', class: 'color-well' });
  const mark = icon('check', 'mark');
  custom.addEventListener('input', () => { node.value = custom.value; });
  custom.addEventListener('change', () => pick(custom.value)); // ピッカーを動かしている間は保存しない
  const node = el('div', {},
    el('div', { class: 'swatches', role: 'group', 'aria-label': '色' }, swatches),
    el('div', { class: 'group' }, el('label', { class: 'cell' }, el('span', { class: 'grow' }, 'ほかの色を選ぶ'), mark, custom)));
  Object.defineProperty(node, 'value', {
    get: () => v,
    set: (c) => {
      v = c.toLowerCase();
      custom.value = v;
      swatches.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.hex === v)));
      mark.classList.toggle('hidden', FOLDER_COLORS.some(([hex]) => hex === v));
    },
  });
  node.value = value;
  return node;
}

export function notice(kind, ...content) {
  return el('div', { class: `notice ${kind}`, role: kind === 'err' ? 'alert' : null }, icon(kind === 'ok' ? 'checkFill' : 'warning'), el('div', { class: 'grow' }, ...content));
}
export function empty(ico, text) { return el('div', { class: 'empty' }, icon(ico), text); }

const topDialog = () => [...document.querySelectorAll('dialog[open]:not(.closing)')].pop();

let toastTimer;
/** action: { label, onclick } を渡すとボタンを付ける（押すとトーストは消える） */
export function toast(message, { error = false, action, ms = action ? 8000 : 2600 } = {}) {
  document.querySelector('.toast')?.remove();
  const t = el('div', { class: `toast glass${error ? ' err' : ''}`, role: error ? 'alert' : 'status' }, icon(error ? 'warning' : 'checkFill'), el('span', {}, message),
    action ? el('button', { type: 'button', onclick: () => { t.remove(); action.onclick(); } }, action.label) : null);
  (topDialog() || document.body).append(t); // モーダル表示中は背面が操作不可になるので、その中に出す
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), error ? Math.max(ms, 5000) : ms);
}

export function showError(e) {
  console.error(e);
  toast(e instanceof ApiError || e instanceof Error ? e.message : String(e), { error: true });
}

/** モーダルの土台。フォーカスの閉じ込めと復帰は <dialog> に任せる */
function modal(panel, label, { onDismiss }) {
  const dlg = el('dialog', { 'aria-label': label }, el('div', { class: 'dlg', onclick: (e) => { if (e.target === e.currentTarget) onDismiss(); } }, panel));
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); onDismiss(); });
  document.body.append(dlg);
  dlg.showModal();
  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    dlg.classList.add('closing');
    const t = dlg.querySelector('.toast');
    if (t) (topDialog() || document.body).append(t);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const end = reduce || matchMedia('(min-width: 768px)').matches ? { opacity: 0 } : { transform: 'translateY(100%)' };
    const done = () => { dlg.close(); dlg.remove(); };
    panel.animate(end, { duration: 200, easing: 'ease-in', fill: 'forwards' }).finished.then(done, done);
  };
}

/**
 * シート。close() を返す。
 * done: { label, onclick } を渡すと右上に確定ボタンを出し、入力途中で閉じようとしたときに確認する。
 */
export function sheet(title, content, { onClose, done } = {}) {
  let dirty = false;
  const close = () => { closeModal(); onClose?.(); };
  const dismiss = async () => {
    if (done && dirty && !(await confirmSheet('変更を破棄しますか？', '保存していない変更は失われます。', '変更を破棄', { danger: true }))) return;
    close();
  };
  const doneBtn = done ? el('button', {
    type: 'button', class: 'bar-btn prominent', onclick: async () => { doneBtn.disabled = true; try { await done.onclick(); } finally { doneBtn.disabled = false; } },
  }, done.label) : el('span');
  const head = el('div', { class: 'sheet-head' },
    el('button', { type: 'button', class: 'bar-btn', style: { justifySelf: 'start' }, 'aria-label': '閉じる', onclick: dismiss }, icon('close')),
    el('h2', {}, title), doneBtn);
  const panel = el('div', { class: 'sheet' }, head, el('div', { class: 'sheet-body', oninput: () => { dirty = true; } }, content));
  // 上部を下へスワイプして閉じる
  let y0 = null;
  head.addEventListener('pointerdown', (e) => { if (!e.target.closest('button')) { y0 = e.clientY; head.setPointerCapture(e.pointerId); } });
  head.addEventListener('pointermove', (e) => { if (y0 != null) panel.style.transform = `translateY(${Math.max(0, e.clientY - y0)}px)`; });
  const release = (e) => { if (y0 == null) return; const d = e.clientY - y0; y0 = null; panel.style.transform = ''; if (e.type === 'pointerup' && d > 100) dismiss(); };
  head.addEventListener('pointerup', release);
  head.addEventListener('pointercancel', release);
  const closeModal = modal(panel, title, { onDismiss: dismiss });
  return close;
}

/** アクションシート。選んだ value（キャンセルなら null）を返す。actions: [{ label, value, role: 'destructive' | 'primary' }] */
export function actionSheet(title, message, actions) {
  return new Promise((resolve) => {
    const finish = (v) => { close(); resolve(v); };
    const panel = el('div', { class: 'asheet' },
      el('h2', {}, title),
      message ? el('div', { class: 'msg' }, message) : null,
      el('div', { class: 'acts' },
        actions.map((a) => el('button', { type: 'button', class: `btn ${a.role === 'destructive' ? 'destructive' : a.role === 'primary' ? 'prominent' : ''}`, onclick: () => finish(a.value) }, a.label)),
        el('button', { type: 'button', class: 'btn', autofocus: true, onclick: () => finish(null) }, 'キャンセル')));
    const close = modal(panel, title, { onDismiss: () => finish(null) });
  });
}

export async function confirmSheet(title, message, okLabel = 'OK', { danger = false } = {}) {
  return (await actionSheet(title, message, [{ label: okLabel, value: true, role: danger ? 'destructive' : 'primary' }])) === true;
}

// ---------- 画面の枠（ナビゲーションバー＋タブバー） ----------
const TABS = [
  { href: '/', key: 'home', ico: 'house', label: 'ホーム' },
  { href: '/plan', key: 'plan', ico: 'calendar', label: '献立' },
  { href: '/recipes', key: 'recipes', ico: 'book', label: 'レシピ' },
  { href: '/shopping', key: 'shopping', ico: 'cart', label: '買い物' },
  { href: '/settings', key: 'settings', ico: 'gear', label: '設定' },
];

/** ナビゲーションバーのボタン */
export function barButton({ ico, label, href, onclick, prominent = false }) {
  return el(href ? 'a' : 'button', { class: `bar-btn ${prominent ? 'prominent' : ''}`, type: href ? null : 'button', href, onclick, 'aria-label': ico ? label : null }, ico ? icon(ico) : label);
}
/** … ボタンと、そこから開くメニュー。items: [{ ico, label, onclick, destructive }] */
export function menuButton(items) {
  const menu = el('div', { class: 'menu glass', popover: 'auto', id: 'more-menu' },
    items.map((i) => cell({ ico: i.ico, title: i.label, kind: i.destructive ? 'destructive' : '', onclick: () => { menu.hidePopover(); i.onclick(); } })));
  document.body.append(menu);
  return el('button', { class: 'bar-btn', type: 'button', 'aria-label': 'その他の操作', popovertarget: 'more-menu' }, icon('more'));
}

/** actions: ナビゲーションバー右側のボタン。配列を入れ子にすると1つのまとまりになる
 *  wide: 広い画面で横幅を使う画面。'split'（一覧と中身）か 'table'（週の表） */
export function shell({ title, tab, back, actions = [], wide = '' }) {
  const inline = el('div', { class: 'title', 'aria-hidden': 'true' });
  const large = el('h1', { class: 'large-title' });
  const top = el('header', { class: 'navbar' },
    el('div', { class: 'lead' }, back ? el('div', { class: 'bar-group glass' }, barButton({ ico: 'back', label: '戻る', href: back })) : null),
    inline,
    el('div', { class: 'trail' }, actions.map((a) => el('div', { class: 'bar-group glass' }, a))));
  const main = el('main', { id: 'main' }, el('div', { class: 'loading' }, '読み込み中…'));
  const nav = el('nav', { class: 'tabbar glass', 'aria-label': 'メインメニュー' },
    TABS.map((t) => el('a', { href: t.href, class: t.key === tab ? 'active' : '', 'aria-current': t.key === tab ? 'page' : null }, icon(t.ico), t.label)));
  if (wide) document.body.classList.add(`wide-${wide}`);
  document.body.prepend(top, large, main, nav);
  const setTitle = (t) => {
    inline.textContent = t; large.textContent = t; document.title = `${t} | こんだて`;
    large.classList.toggle('long', t.length > 12);
  };
  setTitle(title);
  // 大きいタイトルがバーの下に隠れたら、バーの中央に小さく出す
  new IntersectionObserver(([e]) => top.classList.toggle('scrolled', !e.isIntersecting), { rootMargin: '-64px 0px 0px' }).observe(large);
  return { main, setTitle };
}
// iOS Safari で :active（押した時の見た目）を有効にする
document.addEventListener('touchstart', () => {}, { passive: true });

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

/** 1週間 × 朝昼夜の表（広い画面用）。entry(m) と add(date, slot) が各マスの中身を作る */
export function weekTable(start, meals, { entry, add }) {
  const t = today();
  const dates = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  return el('table', { class: 'week-table' },
    el('thead', {}, el('tr', {}, el('td'),
      dates.map((d) => el('th', { scope: 'col', class: d === t ? 'now' : '', 'aria-current': d === t ? 'date' : null }, fmtDate(d), d === t ? el('span', { class: 'badge now' }, '今日') : null)))),
    el('tbody', {}, SLOTS.map((s) => el('tr', {}, el('th', { scope: 'row' }, s.label),
      dates.map((d) => el('td', { class: d === t ? 'now' : '' },
        meals.filter((m) => m.date === d && m.slot === s.key).map(entry), add(d, s)))))));
}
/** 週の表を出せる幅（iPad 横向き・Mac） */
export const tableWidth = matchMedia('(min-width: 1000px)');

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
