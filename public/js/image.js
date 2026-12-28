// アップロードするレシピ画像を、ブラウザの中で縮小して JPEG にする

const TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_BYTES = 300 * 1024; // サーバー側（src/lib/image.ts）の上限と同じ
// 長辺1200px・品質80%から始め、上限に収まるまで順に下げる
const STEPS = [[1200, 0.8], [1200, 0.7], [1200, 0.6], [1000, 0.6], [800, 0.6], [600, 0.5]];

function toJpeg(img, maxSide, quality) {
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // 透明な部分が黒くならないようにする
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
}

function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
    reader.onerror = () => reject(new Error('画像を読み込めませんでした。'));
    reader.readAsDataURL(blob);
  });
}

/** 画像ファイル → { base64, url }。url はプレビュー用で、不要になったら revokeObjectURL する */
export async function compressImage(file) {
  if (!TYPES.includes(file.type)) throw new Error('JPEG・PNG・WebP の画像を選んでください。');
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = src;
    try { await img.decode(); } catch { throw new Error('画像を読み込めませんでした。別の画像でお試しください。'); }
    for (const [side, quality] of STEPS) {
      const blob = await toJpeg(img, side, quality);
      if (!blob) throw new Error('画像を変換できませんでした。別の画像でお試しください。');
      if (blob.size <= MAX_BYTES) return { base64: await toBase64(blob), url: URL.createObjectURL(blob) };
    }
    throw new Error('画像を300KB以下に縮小できませんでした。別の画像でお試しください。');
  } finally { URL.revokeObjectURL(src); }
}
