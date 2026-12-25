// アプリアイコン（PNG）を依存パッケージなしで生成する。
// 使い方: npm run icons  → public/icons/ に出力
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const BG = [200, 85, 61];      // #c8553d
const FG = [255, 248, 240];    // 生成り色

/** 0..1 の正規化座標で「器と湯気」を描く。戻り値は前景の被覆率 0..1 */
function shape(x, y) {
  // 器（下半円）
  const cx = 0.5, cy = 0.5, r = 0.30;
  const inBowl = y >= cy && (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  // 縁
  const inRim = y >= cy - 0.035 && y <= cy + 0.005 && Math.abs(x - cx) <= r + 0.04;
  // 高台
  const inFoot = y >= cy + r - 0.02 && y <= cy + r + 0.04 && Math.abs(x - cx) <= 0.11;
  // 湯気（3本のゆらぎ線）
  let steam = false;
  for (const sx of [0.38, 0.5, 0.62]) {
    if (y >= 0.2 && y <= 0.41) {
      const wave = sx + 0.025 * Math.sin((y - 0.2) * 30);
      if (Math.abs(x - wave) <= 0.018) steam = true;
    }
  }
  return inBowl || inRim || inFoot || steam;
}

function render(size, { padding = 0 } = {}) {
  const ss = 4; // 4x4 スーパーサンプリングでアンチエイリアス
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0; // filter: none
    for (let px = 0; px < size; px++) {
      let hit = 0;
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
        let x = (px + (sx + 0.5) / ss) / size;
        let y = (py + (sy + 0.5) / ss) / size;
        // maskable 用に内側へ縮める
        x = (x - 0.5) / (1 - padding * 2) + 0.5;
        y = (y - 0.5) / (1 - padding * 2) + 0.5;
        if (shape(x, y)) hit++;
      }
      const a = hit / (ss * ss);
      const o = py * (size * 4 + 1) + 1 + px * 4;
      for (let c = 0; c < 3; c++) raw[o + c] = Math.round(BG[c] * (1 - a) + FG[c] * a);
      raw[o + 3] = 255;
    }
  }
  return png(size, size, raw);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, raw) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0; // 8bit RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const out = new URL('../public/icons/', import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL('icon-192.png', out), render(192));
writeFileSync(new URL('icon-512.png', out), render(512));
writeFileSync(new URL('icon-maskable-512.png', out), render(512, { padding: 0.1 }));
writeFileSync(new URL('apple-touch-icon.png', out), render(180));
console.log('icons written to public/icons/');
