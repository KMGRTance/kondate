// D1 の薄いヘルパーと、入力チェック用の小物

import { HTTPException } from 'hono/http-exception';

export async function all<T = Record<string, unknown>>(db: D1Database, sql: string, ...binds: unknown[]): Promise<T[]> {
  const res = await db.prepare(sql).bind(...binds).all<T>();
  return res.results ?? [];
}

export async function first<T = Record<string, unknown>>(db: D1Database, sql: string, ...binds: unknown[]): Promise<T | null> {
  return (await db.prepare(sql).bind(...binds).first<T>()) ?? null;
}

export async function run(db: D1Database, sql: string, ...binds: unknown[]): Promise<D1Result> {
  return db.prepare(sql).bind(...binds).run();
}

/** 400 エラー（日本語メッセージ） */
export function bad(message: string): never {
  throw new HTTPException(400, { message });
}

export function notFound(message = '見つかりませんでした。削除された可能性があります。'): never {
  throw new HTTPException(404, { message });
}

export function conflict(message: string, extra?: Record<string, unknown>): never {
  throw new HTTPException(409, {
    message,
    res: new Response(JSON.stringify({ error: message, ...extra }), {
      status: 409,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    }),
  });
}

export function idParam(v: string | undefined): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) bad('ID が正しくありません。');
  return n;
}

export function optStr(v: unknown, max: number, field: string): string {
  if (v == null) return '';
  if (typeof v !== 'string') bad(`${field}の形式が正しくありません。`);
  const s = v.trim();
  if (s.length > max) bad(`${field}は${max}文字以内で入力してください。`);
  return s;
}

export function optInt(v: unknown, min: number, max: number, field: string): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) bad(`${field}は${min}〜${max}の整数で入力してください。`);
  return n;
}

export async function readJson<T = Record<string, unknown>>(req: { json: () => Promise<unknown> }): Promise<T> {
  try {
    const body = await req.json();
    if (!body || typeof body !== 'object') bad('送信内容が正しくありません。');
    return body as T;
  } catch (e) {
    if (e instanceof HTTPException) throw e;
    bad('送信内容（JSON）を読み取れませんでした。');
  }
}
