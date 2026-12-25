// レシピURLの取り込み。
// 無料枠の CPU 10ms に収めるため、HTML を丸ごと解析しない:
//   - 取得サイズに上限（MAX_BYTES）を設け、超えた分は読まない
//   - HTMLRewriter（ネイティブのストリーミング処理）で JSON-LD・meta・材料リストらしき要素の
//     テキストだけを切り出し、JS 側で JSON.parse するのはその小さな断片だけ

import { parseIngredientLine, type ParsedIngredient } from './quantity';
import { normalizeSourceUrl, safeHttpUrl, stripHtml } from './text';

const MAX_BYTES = 2 * 1024 * 1024; // 2MB
const FETCH_TIMEOUT_MS = 10_000;
const MAX_FALLBACK_ITEMS = 80;

export interface ImportDraft {
  title: string;
  source_url: string;
  image_url: string | null;
  servings: number | null;
  cook_minutes: number | null;
  ingredients: ParsedIngredient[];
  steps: string[];
  tags: string[];
  method: 'json-ld' | 'html' | 'meta';
  warnings: string[];
  truncated: boolean;
}

export class ImportError extends Error {
  constructor(public code: 'invalid_url' | 'blocked' | 'not_found' | 'fetch_failed' | 'not_html' | 'no_recipe', message: string) {
    super(message);
  }
}

/** 上限バイト数で打ち切るストリーム */
function limitStream(body: ReadableStream<Uint8Array>, max: number, onTruncate: () => void): ReadableStream<Uint8Array> {
  let total = 0;
  const reader = body.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) { controller.close(); return; }
      total += value.byteLength;
      if (total > max) {
        const keep = value.byteLength - (total - max);
        if (keep > 0) controller.enqueue(value.subarray(0, keep));
        onTruncate();
        controller.close();
        reader.cancel().catch(() => {});
        return;
      }
      controller.enqueue(value);
    },
    cancel() { reader.cancel().catch(() => {}); },
  });
}

export interface Extracted {
  jsonLd: string[];
  meta: Record<string, string>;
  title: string;
  fallbackIngredients: string[];
  fallbackSteps: string[];
}

/** HTMLRewriter で必要な断片だけを抜き出す */
async function extract(res: Response, onTruncate: () => void): Promise<Extracted> {
  const out: Extracted = { jsonLd: [], meta: {}, title: '', fallbackIngredients: [], fallbackSteps: [] };
  let currentLd: string[] | null = null;
  let titleBuf = '';

  const collector = (target: string[]) => {
    let buf = '';
    return {
      element(el: Element) {
        buf = '';
        el.onEndTag(() => {
          const t = buf.replace(/\s+/g, ' ').trim();
          if (t && target.length < MAX_FALLBACK_ITEMS) target.push(stripHtml(t));
        });
      },
      text(t: Text) { buf += t.text; },
    };
  };

  const rewriter = new HTMLRewriter()
    .on('script[type="application/ld+json"]', {
      element() { currentLd = []; out.jsonLd.push(''); },
      text(t) {
        if (!currentLd) return;
        currentLd.push(t.text);
        if (t.lastInTextNode) { out.jsonLd[out.jsonLd.length - 1] = currentLd.join(''); currentLd = null; }
      },
    })
    .on('meta', {
      element(el) {
        const key = el.getAttribute('property') ?? el.getAttribute('name');
        const content = el.getAttribute('content');
        if (key && content && /^(og:|twitter:|description$)/i.test(key)) out.meta[key.toLowerCase()] = content;
      },
    })
    .on('title', { text(t) { titleBuf += t.text; } })
    // 構造化データが無いサイト向けの簡易抽出（材料・手順らしいリスト）
    .on('[class*="ingredient"] li, [id*="ingredient"] li, [class*="material"] li, [class*="zairyo"] li', collector(out.fallbackIngredients))
    .on('[class*="instruction"] li, [class*="step"] li, [class*="process"] li, [class*="howto"] li', collector(out.fallbackSteps));

  const body = res.body ? limitStream(res.body, MAX_BYTES, onTruncate) : null;
  const transformed = rewriter.transform(new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } }));
  await transformed.body?.pipeTo(new WritableStream());
  out.title = stripHtml(titleBuf).trim();
  return out;
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

function isRecipeNode(n: Json): n is { [k: string]: Json } {
  if (!n || typeof n !== 'object' || Array.isArray(n)) return false;
  const t = n['@type'];
  return t === 'Recipe' || (Array.isArray(t) && t.includes('Recipe'));
}

function findRecipe(n: Json, depth = 0): { [k: string]: Json } | null {
  if (depth > 6 || !n || typeof n !== 'object') return null;
  if (Array.isArray(n)) {
    for (const x of n) { const r = findRecipe(x, depth + 1); if (r) return r; }
    return null;
  }
  if (isRecipeNode(n)) return n;
  for (const k of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement']) {
    if (k in n) { const r = findRecipe(n[k], depth + 1); if (r) return r; }
  }
  return null;
}

function str(v: Json | undefined): string {
  if (typeof v === 'string') return stripHtml(v).trim();
  if (typeof v === 'number') return String(v);
  return '';
}

function imageOf(v: Json | undefined): string | null {
  if (!v) return null;
  if (typeof v === 'string') return safeHttpUrl(v);
  if (Array.isArray(v)) { for (const x of v) { const u = imageOf(x); if (u) return u; } return null; }
  if (typeof v === 'object') return imageOf((v as Record<string, Json>).url ?? (v as Record<string, Json>).contentUrl);
  return null;
}

/** ISO8601 の期間（PT1H30M）を分に */
export function durationMinutes(v: Json | undefined): number | null {
  if (typeof v !== 'string') return null;
  const m = v.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i);
  if (!m) return null;
  const min = Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  return min > 0 ? min : null;
}

function servingsOf(v: Json | undefined): number | null {
  const s = Array.isArray(v) ? v.map((x) => str(x)).join(' ') : str(v);
  const m = s.normalize('NFKC').match(/(\d+)/);
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n > 0 && n < 100 ? n : null;
}

function stepsOf(v: Json | undefined, out: string[] = [], depth = 0): string[] {
  if (!v || depth > 5) return out;
  if (typeof v === 'string') {
    for (const line of stripHtml(v).split(/\n+/)) { const t = line.trim(); if (t) out.push(t); }
  } else if (Array.isArray(v)) {
    for (const x of v) stepsOf(x, out, depth + 1);
  } else if (typeof v === 'object') {
    const o = v as Record<string, Json>;
    if (o.itemListElement) stepsOf(o.itemListElement, out, depth + 1);
    else { const t = str(o.text) || str(o.name); if (t) out.push(t); }
  }
  return out;
}

function listOf(v: Json | undefined): string[] {
  if (Array.isArray(v)) return v.map((x) => str(x)).filter(Boolean);
  if (typeof v === 'string') return v.split(/[,、，]/).map((s) => stripHtml(s).trim()).filter(Boolean);
  return [];
}

export function parseIngredientLines(lines: string[]): ParsedIngredient[] {
  const out: ParsedIngredient[] = [];
  let group = '';
  for (const line of lines) {
    const p = parseIngredientLine(line, group);
    if (!p) continue;
    if (p.kind === 'group') { group = p.label; continue; }
    const { kind: _k, ...item } = p;
    out.push(item);
  }
  return out;
}

/** 抜き出した断片から下書きを組み立てる（テストしやすいよう fetch と分離） */
export function buildDraft(sourceUrl: string, ex: Extracted, truncated: boolean): ImportDraft {
  const warnings: string[] = [];
  if (truncated) warnings.push('ページが大きいため先頭の 2MB だけを読みました。材料・手順が欠けていないか確認してください。');

  let recipe: { [k: string]: Json } | null = null;
  for (const raw of ex.jsonLd) {
    if (!raw.trim()) continue;
    try {
      const json = JSON.parse(raw.replace(/^\s*<!--|-->\s*$/g, '').replace(/^\s*\/\/<!\[CDATA\[|\/\/\]\]>\s*$/g, '')) as Json;
      recipe = findRecipe(json);
      if (recipe) break;
    } catch {
      // 壊れた JSON-LD は無視して次へ
    }
  }

  const metaTitle = ex.meta['og:title'] || ex.title;
  const metaImage = safeHttpUrl(ex.meta['og:image'] || ex.meta['twitter:image']);

  if (recipe) {
    const ingredientLines = listOf(recipe.recipeIngredient ?? recipe.ingredients);
    // タグ「候補」（自動では付けず、編集画面で選べるようにする）。英語だけのもの（main course 等）は除く
    const tags = [...new Set([...listOf(recipe.recipeCategory), ...listOf(recipe.keywords)])]
      .filter((t) => /[\u3040-\u30ff\u4e00-\u9fff]/.test(t) && t.length <= 20)
      .slice(0, 12);
    const total = durationMinutes(recipe.totalTime);
    const parts = (durationMinutes(recipe.cookTime) ?? 0) + (durationMinutes(recipe.prepTime) ?? 0);
    const draft: ImportDraft = {
      title: str(recipe.name) || metaTitle,
      source_url: sourceUrl,
      image_url: imageOf(recipe.image) ?? metaImage,
      servings: servingsOf(recipe.recipeYield),
      cook_minutes: total ?? (parts || null),
      ingredients: parseIngredientLines(ingredientLines),
      steps: stepsOf(recipe.recipeInstructions),
      tags,
      method: 'json-ld',
      warnings,
      truncated,
    };
    if (draft.ingredients.length === 0) warnings.push('材料が取得できませんでした。テキスト貼り付けか手入力で補ってください。');
    if (draft.steps.length === 0) warnings.push('手順が取得できませんでした。手入力で補ってください。');
    return draft;
  }

  const ingredients = parseIngredientLines(ex.fallbackIngredients);
  const method = ingredients.length > 0 ? 'html' : 'meta';
  warnings.push(
    method === 'html'
      ? 'レシピの構造化データが無いページのため、本文から推測して取り込みました。内容をよく確認してください。'
      : 'レシピの構造化データが無いページのため、タイトルと画像だけ取り込みました。材料はテキスト貼り付けか手入力で追加してください。',
  );
  if (!metaTitle && ingredients.length === 0) {
    throw new ImportError('no_recipe', 'このページからレシピ情報を読み取れませんでした。手入力かテキスト貼り付けで登録してください。');
  }
  return {
    title: metaTitle,
    source_url: sourceUrl,
    image_url: metaImage,
    servings: null,
    cook_minutes: null,
    ingredients,
    steps: ex.fallbackSteps.slice(0, 50),
    tags: [],
    method,
    warnings,
    truncated,
  };
}

export async function importFromUrl(input: string): Promise<ImportDraft> {
  const url = normalizeSourceUrl(input);
  if (!url) throw new ImportError('invalid_url', 'URL の形式が正しくありません（http:// か https:// で始まる URL を貼ってください）。');

  let res: Response;
  try {
    res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'ja,en;q=0.5',
      },
    });
  } catch (e) {
    const timeout = e instanceof Error && /timeout|abort/i.test(e.name + e.message);
    throw new ImportError('fetch_failed', timeout
      ? 'サイトの応答がありませんでした（10秒でタイムアウト）。時間をおいて試すか、手入力で登録してください。'
      : 'サイトに接続できませんでした。URL を確認するか、手入力で登録してください。');
  }

  if ([401, 403, 429, 503].includes(res.status)) {
    throw new ImportError('blocked', `サイト側に取得を拒否されました（HTTP ${res.status}）。このサイトは自動取り込みできないため、手入力かテキスト貼り付けで登録してください。`);
  }
  if (res.status === 404 || res.status === 410) {
    throw new ImportError('not_found', 'ページが見つかりませんでした（削除されたか URL が違います）。');
  }
  if (!res.ok) {
    throw new ImportError('fetch_failed', `サイトからエラーが返りました（HTTP ${res.status}）。手入力で登録してください。`);
  }
  const ct = res.headers.get('content-type') ?? '';
  if (ct && !/html/i.test(ct)) {
    throw new ImportError('not_html', 'このURLはWebページ（HTML）ではないため取り込めません。');
  }

  let truncated = false;
  const ex = await extract(res, () => { truncated = true; });
  return buildDraft(normalizeSourceUrl(res.url) ?? url, ex, truncated);
}
