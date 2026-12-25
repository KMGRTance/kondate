// Cloudflare Access の JWT（Cf-Access-Jwt-Assertion）を Worker 側でも検証する。
// Access の設定ミスで保護が外れても API を開かない（fail closed）ための二重チェック。

interface Jwk { kid: string; kty: string; n: string; e: string; alg?: string }

let keyCache: { team: string; fetchedAt: number; keys: Map<string, CryptoKey> } | null = null;
const KEY_TTL_MS = 60 * 60 * 1000;

function b64urlToBytes(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64urlJson<T>(s: string): T {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(s))) as T;
}

async function getKey(team: string, kid: string, forceRefresh = false): Promise<CryptoKey | undefined> {
  const fresh = keyCache && keyCache.team === team && Date.now() - keyCache.fetchedAt < KEY_TTL_MS;
  if (!fresh || forceRefresh) {
    const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
    if (!res.ok) throw new Error(`Access の公開鍵を取得できませんでした（HTTP ${res.status}）`);
    const body = (await res.json()) as { keys: Jwk[] };
    const keys = new Map<string, CryptoKey>();
    for (const jwk of body.keys ?? []) {
      const key = await crypto.subtle.importKey(
        'jwk',
        { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true } as JsonWebKey,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify'],
      );
      keys.set(jwk.kid, key);
    }
    keyCache = { team, fetchedAt: Date.now(), keys };
  }
  return keyCache!.keys.get(kid);
}

export interface AccessIdentity {
  email: string;
}

/** 検証に成功すれば利用者を返し、失敗なら null。 */
export async function verifyAccessJwt(token: string, team: string, aud: string): Promise<AccessIdentity | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let header: { alg?: string; kid?: string };
  let payload: { aud?: string | string[]; exp?: number; nbf?: number; iss?: string; email?: string; common_name?: string };
  try {
    header = b64urlJson(parts[0]);
    payload = b64urlJson(parts[1]);
  } catch {
    return null;
  }
  if (header.alg !== 'RS256' || !header.kid) return null;

  let key = await getKey(team, header.kid);
  if (!key) key = await getKey(team, header.kid, true); // 鍵のローテーション直後
  if (!key) return null;

  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    b64urlToBytes(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  if (!ok) return null;

  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp < now - 30) return null;
  if (typeof payload.nbf === 'number' && payload.nbf > now + 30) return null;
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(aud)) return null;
  if (payload.iss && payload.iss !== `https://${team}`) return null;

  // サービストークン（自動化用）は email の代わりに common_name を持つ
  const email = payload.email ?? (payload.common_name ? `service:${payload.common_name}` : 'unknown');
  return { email };
}

export function readAccessToken(req: Request): string | null {
  const h = req.headers.get('Cf-Access-Jwt-Assertion');
  if (h) return h;
  const cookie = req.headers.get('Cookie') ?? '';
  const m = cookie.match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}
