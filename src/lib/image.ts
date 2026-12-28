// アップロードされたレシピ画像の検証と変換。
// D1 の BLOB は数値の配列として返り、無料枠の CPU 時間（10ms）を圧迫するため、base64 の文字列で持つ。

import { bad } from './db';

export const MAX_IMAGE_BYTES = 300 * 1024;

/** base64 の JPEG か確かめて返す。画面側で縮小・JPEG 化してから送る約束 */
export function parseImage(v: unknown): string {
  if (typeof v !== 'string' || !v) bad('画像の形式が正しくありません。');
  const bytes = Math.floor((v.length * 3) / 4) - (v.endsWith('==') ? 2 : v.endsWith('=') ? 1 : 0);
  if (bytes > MAX_IMAGE_BYTES) {
    bad(`画像が大きすぎます（${Math.ceil(bytes / 1024)}KB）。${MAX_IMAGE_BYTES / 1024}KB 以下にしてください。`);
  }
  // '/9j/' は JPEG の先頭3バイト（FF D8 FF）
  if (!v.startsWith('/9j/') || v.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(v)) bad('画像の形式が正しくありません（JPEG だけを保存できます）。');
  return v;
}

export function base64ToBytes(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
