import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from './types';
import { readAccessToken, verifyAccessJwt } from './lib/access';
import { recipes } from './routes/recipes';
import { folders } from './routes/folders';
import { meals } from './routes/meals';
import { shopping } from './routes/shopping';
import { ingredients } from './routes/ingredients';
import { misc } from './routes/misc';
import { backup } from './routes/backup';

const app = new Hono<AppEnv>();

// 認証: Cloudflare Access の JWT を検証（Access 側の設定が外れても API は開かない）
app.use('/api/*', async (c, next) => {
  const host = new URL(c.req.url).hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1';
  if (isLocal && c.env.DEV_BYPASS_ACCESS === '1') {
    c.set('user', c.env.DEV_USER_EMAIL || 'dev@localhost');
    return next();
  }
  if (!c.env.ACCESS_AUD || !c.env.ACCESS_TEAM_DOMAIN) {
    return c.json({ error: 'Cloudflare Access の設定（ACCESS_AUD）が未設定のため、安全のため停止しています。README の手順で設定してください。' }, 503);
  }
  const token = readAccessToken(c.req.raw);
  const identity = token ? await verifyAccessJwt(token, c.env.ACCESS_TEAM_DOMAIN, c.env.ACCESS_AUD) : null;
  if (!identity) {
    return c.json({ error: 'ログインの有効期限が切れたか、認証されていません。ページを再読み込みしてログインし直してください。' }, 401);
  }
  c.set('user', identity.email);
  await next();
});

// API はキャッシュさせない（家族の端末間で最新を見せる）。画像だけは routes/recipes.ts で個別に指定する
app.use('/api/*', async (c, next) => {
  await next();
  if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
});

app.route('/api/recipes', recipes);
app.route('/api/folders', folders);
app.route('/api/meals', meals);
app.route('/api/shopping-lists', shopping);
app.route('/api/ingredients', ingredients);
app.route('/api/backup', backup);
app.route('/api', misc);
// エクスポートは短い URL でも呼べるようにする
app.get('/api/export', (c) => c.redirect('/api/backup/export', 302));

app.notFound((c) => c.json({ error: 'API が見つかりません。' }, 404));

app.onError((err, c) => {
  if (err instanceof HTTPException) {
    if (err.res) return err.res;
    return c.json({ error: err.message || 'エラーが発生しました。' }, err.status);
  }
  const msg = err instanceof Error ? err.message : String(err);
  console.error('unhandled', msg, err instanceof Error ? err.stack : '');
  if (/free tier daily row (read|write) limit|exceeded D1/i.test(msg)) {
    return c.json({ error: 'Cloudflare 無料枠の1日の上限に達したため、一時的に保存・読み込みができません。日本時間の朝9時に自動で解除されます（料金は発生しません）。' }, 503);
  }
  if (/UNIQUE constraint failed/i.test(msg)) {
    return c.json({ error: '同じ内容が既に登録されています。' }, 409);
  }
  return c.json({ error: 'サーバーでエラーが発生しました。時間をおいて再度お試しください。' }, 500);
});

export default app;
