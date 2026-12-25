// 文字列の正規化ユーティリティ

/** 全角英数・記号を半角へ寄せ、空白・波ダッシュ・分数を統一する。 */
export function normalizeText(input: string): string {
  return (input ?? '')
    .normalize('NFKC') // 全角数字→半角、㎏→kg、½→1⁄2、（）→() など
    .replace(/\u2044/g, '/') // 分数スラッシュ
    .replace(/[~\u301C\uFF5E\u223C]/g, '〜') // 波ダッシュ類
    .replace(/[\u2010-\u2015\u2212]/g, '-') // ハイフン類
    .replace(/[\u200B\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 材料名の照合用キー。表示用ではなく、名寄せの突き合わせに使う。 */
export function ingredientKey(name: string): string {
  return normalizeText(name)
    .replace(/^[・●○◯■□◆◇★☆※*•\-]+/, '')
    .replace(/\s/g, '')
    .toLowerCase();
}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'",
};

/** HTML 実体参照とタグを取り除く（JSON-LD 内の文字列向けの軽量版）。 */
export function stripHtml(input: string): string {
  return (input ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|div)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+|#39);/gi, (m, code: string) => {
      const lower = code.toLowerCase();
      if (lower.startsWith('#x')) return safeFromCodePoint(parseInt(lower.slice(2), 16), m);
      if (lower.startsWith('#')) return safeFromCodePoint(parseInt(lower.slice(1), 10), m);
      return ENTITIES[lower] ?? m;
    });
}

function safeFromCodePoint(cp: number, fallback: string): string {
  try {
    return Number.isFinite(cp) ? String.fromCodePoint(cp) : fallback;
  } catch {
    return fallback;
  }
}

/** http / https の URL だけを通す。それ以外（javascript: など）は null。 */
export function safeHttpUrl(input: unknown): string | null {
  if (typeof input !== 'string' || !input.trim()) return null;
  try {
    const u = new URL(input.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** 出典URLの重複判定用の正規化（#以降・utm系パラメータ・末尾スラッシュを除去）。 */
export function normalizeSourceUrl(input: unknown): string | null {
  const safe = safeHttpUrl(input);
  if (!safe) return null;
  const u = new URL(safe);
  u.hash = '';
  for (const key of [...u.searchParams.keys()]) {
    if (/^(utm_|fbclid$|gclid$|yclid$|ref$|from$)/i.test(key)) u.searchParams.delete(key);
  }
  let s = u.toString();
  if (u.pathname.length > 1 && s.endsWith('/') && !u.search) s = s.slice(0, -1);
  return s;
}
