# こんだて（家庭用 献立管理アプリ）

夫婦2人で使う、レシピ・献立カレンダー・買い物リストの小さな Web アプリです。
Cloudflare Workers + D1（SQLite）で動き、Cloudflare Access（許可メールのみ）で守ります。

- 本番: https://kondate.kinoie.workers.dev
- Homehub（homehub.kinoie.workers.dev）とは **別 Worker・別 D1**（献立側の不具合が Homehub に波及しないため）

## 構成

| 部分 | 内容 |
|---|---|
| API | `src/`（Hono + TypeScript）。`/api/*` だけ Worker が動く |
| 画面 | `public/`（ビルド不要の素の HTML/CSS/JS）。Workers Static Assets で配信 |
| DB | D1 `kondate`。スキーマは `migrations/`、Muse 向けの説明は [docs/muse.md](docs/muse.md) |
| 認証 | Cloudflare Access。Worker 側でも Access の JWT を検証し、設定が外れていても API は開かない |
| 日付 | 「今日」はすべて Asia/Tokyo 基準（`APP_TZ`） |

### 画面幅による表示の違い

| 幅 | 献立 | ホーム | レシピ |
|---|---|---|---|
| 〜767px（iPhone） | 日付を選んで1日ずつ | 今日・明日 | 一覧 → 中身へ移動 |
| 768〜839px | 7日を縦に並べる | 今日・明日 | 一覧 → 中身へ移動 |
| 840〜999px | 7日を縦に並べる | 今日・明日 | 一覧と中身を横に並べる |
| 1000px〜（iPad 横向き・Mac） | 週の表 | 週の表 | 一覧と中身を横に並べる |

フォルダの一覧は、〜767px が2列、768〜839px が3列、840px〜 が4列です。

### レシピの「すべて / フォルダ」

- レシピ画面は `[すべて | フォルダ]` で切り替えます。初回はフォルダで、選んだ表示は端末ごとに記憶します。
- フォルダは専用のテーブルではなく、`tags` の `kind = 'folder'` の行です。1つのレシピを複数のフォルダに入れられます。
- 先頭の「お気に入り」「未分類」は自動で集まる固定のフォルダです。未分類は、フォルダが1つも付いていないレシピ（通常タグだけのものも含む）です。
- フォルダの色は、フォルダ画面の「編集」から変えられます（DB に保存するので家族で共有）。改名・削除・並び替えの画面はありません。

### 献立の追加と取り消し

- 追加シートは「検索 / フォルダ / お気に入り / 最近 / 自由入力」から選びます。「フォルダ」は、フォルダ（先頭は未分類）を選んでから、その中のレシピを久しぶり順で選びます。
- 献立から外してもレシピ自体は消えません。「作った」の献立では、作った記録・評価・メモも一緒に消えます。
- 外した直後の約8秒間は、画面下の「取り消す」で元に戻せます（日付・朝昼夜・並び順・人数・状態・評価・メモ。調理回数と最終調理日も計算し直します）。画面を移動すると取り消せません。

## 無料枠について（月額0円で運用）

Cloudflare の **Workers Free プランの範囲内だけ**で動きます。有料 API・R2 などのストレージ・独自ドメインは使っていません。

- 画像は、出典サイトの画像 URL を参照するか、アップロードした画像（レシピに1枚、手順ごとに1枚）を D1 に保存します（R2 は使いません）。
- アップロードする画像は、ブラウザ側で長辺1200px・300KB以下の JPEG に縮小してから送ります。サーバー側でも300KBを超える画像は拒否します。D1 の無料枠は1データベース500MBなので、上限いっぱいの画像でも約1,200枚分です。
- レシピの解析は JSON-LD とルールベースのテキスト解析だけで行い、AI API は呼びません。
- 献立や買い物リストを定期的に取りにいく処理（ポーリング）はありません。画面に戻ったときと「更新」ボタンを押したときだけ再取得します。

### 上限を超えたらどうなるか（課金されず、エラーで止まる）

Workers Free プランは従量課金がない契約です。上限を超えても料金は発生せず、その日のリクエストがエラーになります。

- Workers: 1日10万リクエストを超えるとエラー。CPU 時間（1回10ms）を超えたリクエストは、その1回だけエラー。
- D1: 2026-09-01 から無料枠の上限が実際に適用されています。読み取り500万行/日・書き込み10万行/日を超えると、クエリがエラーになります。この場合アプリは「無料枠の1日の上限に達しました。日本時間の朝9時に自動で解除されます」と表示します。
- 上限は毎日 00:00 UTC（日本時間 9:00）にリセットされます。

> 注意: アカウントを Workers Paid（$5/月〜）に切り替えると、上限を超えた分が課金される仕組みに変わります。このアプリは Paid への切り替えを前提にしていません。
>
> **確認方法**: ダッシュボードの **Workers & Pages → Plans（プラン）** が「Free」になっていれば、上限を超えても課金されずにエラーで止まります。

### 見積もり（2人で1日に API を300回使うと仮定。かなり多め）

| 制限（Free） | 主に使う機能 | 1日の見込み | 割合 |
|---|---|---|---|
| Workers 10万リクエスト/日 | `/api/*` だけ（画面・JS はリクエストに数えない。アップロードした画像は、端末ごとに最初の1回だけ数える） | 約300 | 0.3% |
| CPU 10ms/リクエスト | URL 取り込み（取得は2MBまで。HTMLRewriter で JSON-LD だけ切り出す）、買い物リスト集計 | 数ms/回 | 超えた場合はその1回だけエラー → 手入力に切り替え |
| 外部 fetch 50件/リクエスト | URL 取り込みで1件 | 1件 | 2% |
| D1 読み取り 500万行/日 | レシピ検索（最大でも数千行/回）、週表示（数十行）、買い物リスト作成（約1千行）、エクスポート（全行） | 数十万行 | 〜7% |
| D1 書き込み 10万行/日 | レシピ保存（インデックス込みで約60行/件）、チェック操作（約2行/回） | 約1千行 | 1% |
| D1 ストレージ 5GB（1DB 500MB） | レシピ1件 約5KB | 1000件で約5MB | 0.1% |

## ローカル開発

```bash
npm install
cp .dev.vars.example .dev.vars        # ローカルでは Access の検証をスキップ（localhost のときだけ有効）
npm run db:migrate:local              # ローカル D1 にスキーマと材料辞書を作成
npm run db:seed:local                 # サンプル（レシピ3件 + 今週の献立）を投入
npm run dev                           # http://127.0.0.1:8787
npm test                              # 分量解析・買い物リスト集計・フォルダ・画像・献立・データの状態の API と、バックアップの保存順序のテスト
npm run typecheck
```

## 初回デプロイ手順

1. Cloudflare にログインする: `npx wrangler login`
2. D1 を作成する: `npx wrangler d1 create kondate`
   - 表示された `database_id` を `wrangler.toml` の `[[d1_databases]]` に書き込む
3. 本番 D1 にマイグレーションを適用する: `npm run db:migrate:remote`
4. 下の「Cloudflare Access の設定」を済ませ、Access アプリの AUD タグを `wrangler.toml` の `ACCESS_AUD` に書き込む
5. デプロイする: `npm run deploy`
6. （任意）サンプルデータを入れる: `npm run db:seed:remote`。サンプルのレシピ名には「【サンプル】」が付いているので、不要になったら画面から削除する

2回目以降は `npm run deploy` だけで済みます。スキーマを変えたときは、先に `npm run db:migrate:remote` を実行してください。

## Cloudflare Access の設定

**守る範囲**

- 本番 URL: `kondate.kinoie.workers.dev` を Access で守ります。
- プレビュー URL: `wrangler.toml` の `preview_urls = false` で無効にしています（Homehub と同じ）。プレビューだけ認証なしで公開されることはありません。
- 二重の守り: Worker 側でも Access の JWT を検証しています。Access の設定が外れても、API はデータを返さず 401 または 503 になります。

**手順（ダッシュボード）**

1. Cloudflare ダッシュボードで **Workers & Pages → kondate → Settings → Domains & Routes** を開き、workers.dev の行で **Cloudflare Access を有効化**する。または **Zero Trust → Access → Applications → Add an application → Self-hosted** で、ドメインに `kondate.kinoie.workers.dev` を指定する。
2. **Policies**: Homehub と同じ再利用ポリシー **「Family mail」**（許可メールのみ）を割り当てる。
3. **Session Duration**: 家族利用なので長めの **1 month** にする（毎回ログインしなくて済む）。
4. 作成したアプリの **Overview → Application Audience (AUD) Tag** をコピーし、`wrangler.toml` の `ACCESS_AUD` に貼って `npm run deploy` を実行する。
5. 確認: シークレットウィンドウで `https://kondate.kinoie.workers.dev/` と `https://kondate.kinoie.workers.dev/api/me` を開き、どちらも Access のログイン画面になることを確かめる。

`ACCESS_TEAM_DOMAIN`（`fragrant-heart-a079.cloudflareaccess.com`）は、Zero Trust のチームドメインです。

## データの状態（月1回の確認用）

画面「設定 → データの状態」で、次の数字を確認できます。

- 件数: レシピ・要確認・フォルダ・未分類・献立・買い物リスト。要確認が1件以上あると目立つ表示になり、押すと要確認のレシピだけの一覧を開きます。
- アップロード画像の枚数・容量と、D1 の無料枠（1データベース500MB）に占める割合の目安。容量は D1 に保存している大きさ（base64。元の JPEG の約1.33倍）で、文字データは含みません。
- 最終バックアップ日時。未実施のときと、30日以上たったときは注意表示になります。

## バックアップと復元

- **エクスポート**: 画面「設定 → バックアップをダウンロード」または `GET /api/backup/export`。レシピ・献立などの全データを JSON で取り出す（`app_settings` は対象外）。
- **最終バックアップ日時**: 画面で画像まで含めたファイルを作り終え、保存を始める直前に、D1 の `app_settings`（`last_backup_at`）へ記録します（iPhone の Safari は、保存を始めると通信中のリクエストを中断するため）。保存の確認で「キャンセル」を選んでも記録は残ります。`GET /api/backup/export` を直接呼んだだけでは記録しません。復元しても、この日時は変わりません。
- 画像は1枚ずつ取り出し、画面側で同じファイルにまとめます（`tables.recipe_images` / `tables.recipe_step_images`）。`GET /api/backup/export` を直接呼んだ場合、画像の本体は含まれません。
- **復元**: 画面「設定 → バックアップから復元」。現在のデータを全部消してからバックアップの内容を入れ直す。1回のリクエストの制限に収まるよう、200行ずつ分けて送る。
- フォルダの種別・色・並び順（`tags` の `kind` / `color` / `sort_order`）も保存される。これらが無い旧形式のファイルも復元でき、その場合は初期フォルダ20件を登録し直し、同じ名前のタグをフォルダにする。
- JSON の形: `{ "app": "kondate", "version": 1, "exported_at": "...", "tables": { "recipes": [...], ... } }`

## API 一覧（すべて `/api` 以下、JSON）

| メソッド・パス | 内容 |
|---|---|
| `GET /me` | ログイン中のメールアドレスと今日の日付（東京） |
| `GET /home` | 今日・明日の献立と、直近の買い物リスト |
| `GET /recipes?q=&ingredient=&tag=&fav=1&untagged=1&review=1&sort=recent\|last_cooked\|least_recent\|count\|title&limit=&offset=` | レシピの一覧・検索。`untagged=1` はフォルダが付いていないもの。タグは `tags`（名前）と `tag_details`（種別・色付き）で、フォルダが先 |
| `GET /recipes/duplicates?url=&title=&exclude=` | 重複チェック（出典URLは utm と # を除いて比べる） |
| `GET /recipes/:id` / `POST /recipes` / `PUT /recipes/:id` / `PATCH /recipes/:id` / `DELETE /recipes/:id` | レシピの取得・作成・更新・お気に入りなどの部分更新・削除 |
| `GET /recipes/:id/image` | アップロードした画像（JPEG）。登録・差し替え・削除は `POST` / `PUT /recipes` の `uploaded_image`（base64 の JPEG / `null` で削除 / 省略で変更なし）。URL は `uploaded_image_url` で返る |
| `GET /recipes/:id/steps/:stepId/image` / `PUT` `{image}` | 手順の画像（JPEG）の取得 / 登録・差し替え（base64 の JPEG）・削除（`null`）。手順の `id` と画像の URL は `GET /recipes/:id` の `step_details` で返る。`PUT /recipes/:id` の `steps` は、`{id,text}` で送ると並び替えや書き換えをしても画像が残る（文字列だけなら、文章が同じ手順の画像が残る） |
| `POST /import/url` `{url}` | URL から取り込んだ下書きを返す（保存はしない） |
| `POST /import/text` `{text}` | 材料テキストを解析する |
| `GET /tags` | 使われているタグの一覧（件数・種別・色付き。フォルダも含む） |
| `GET /folders` | フォルダの一覧（色・並び順・件数。0件も含む）と、お気に入り・未分類の件数 |
| `POST /folders` `{name,color?}` / `PATCH /folders/:id` `{color}` | フォルダの作成（末尾に追加。同名のフォルダ・タグがあると 409）・色の変更。色は `#rrggbb` のみ |
| `GET /meals?from=&to=` / `POST /meals` / `PATCH /meals/:id` / `DELETE /meals/:id` | 献立の取得・追加・更新（状態・★・メモ・人数・移動）・削除。`DELETE` は消した内容を `deleted` で返し、それを `POST /meals` にそのまま送ると復元できる（`POST` は `rating`・`position`・`cooked_at` も任意で受け取る） |
| `GET /shopping-lists` / `POST /shopping-lists` `{start_date,end_date,force_new?}` | 買い物リストの履歴・作成（同じ期間のリストがあると 409 を返す） |
| `GET /shopping-lists/:id` / `GET /shopping-lists/:id/text` / `DELETE /shopping-lists/:id` | リストの取得・テキスト出力・削除 |
| `POST /shopping-lists/:id/regenerate` `{confirm?}` | 献立の変更を反映（チェック・家にある・手動追加は引き継ぐ） |
| `POST /shopping-lists/:id/items` / `PATCH /shopping-lists/:id/items/:itemId` / `DELETE …` | 項目の手動追加・チェックなどの更新・削除 |
| `GET /ingredients` / `POST` / `PUT /:id` / `DELETE /:id` | 材料辞書の取得・追加・更新・削除 |
| `POST /ingredients/:id/aliases` / `DELETE /ingredients/:id/aliases/:alias` / `POST /ingredients/:id/merge` `{from_id}` | 別名の追加・削除、材料の統合 |
| `GET /backup/export` / `GET /backup/images/:id` / `GET /backup/step-images/:id` / `POST /backup/restore/begin` / `POST /backup/restore/rows` / `POST /backup/restore/finish` / `POST /backup/complete` / `GET /backup/stats` | バックアップの取り出し、復元、最終バックアップ日時の記録、データの状態（件数・画像の容量・最終バックアップ日時）の確認 |

## 買い物リストの集計ルール

- 対象は、指定した期間の「予定」状態の献立（「作った」「スキップ」は含めない）。
- 表記ゆれは、材料辞書の代表名と別名でまとめる（醤油/しょうゆ、米/ご飯 など）。
- 分量は「予定人数 ÷ レシピの基準人数」で換算してから合計する。
  - g と kg、ml と L と大さじ・小さじ・カップは換算して合算する。
  - 換算できない単位は「2個 + 1パック」のように併記する。
  - 「2〜3個」のような範囲は、少ないほう（下限）で集計する。
- 調味料と主食扱いの材料（米など）は、名前だけを表示する。水は出さない。
- 「適量」「少々」など数値にできない分量は、そのままの表記で出す。
- 並び順はカテゴリ順（野菜 → 肉・魚 → 卵・乳製品 → 乾物・缶詰 → 調味料 → 主食 → その他）。

## 変更履歴

- 2026-12-29: iPhone でバックアップをダウンロードしても、最終バックアップ日時が記録されない不具合を修正
- 2026-12-29: 設定画面に「データの状態」を追加（`migrations/0006_app_settings.sql`。件数・画像の容量・最終バックアップ日時）
- 2026-12-28: 献立の追加シートに「フォルダ」を追加。献立から外すときの説明を改善し、直後の「取り消す」を追加
- 2026-12-28: 手順ごとの画像と、手順の並び替えを追加（`migrations/0005_recipe_step_images.sql`。バックアップ対応）
- 2026-12-28: レシピ画像のアップロードを追加（`migrations/0004_recipe_images.sql`。編集画面での登録・差し替え・削除、バックアップ対応）
- 2026-12-27: レシピのフォルダ表示を追加（`migrations/0003_folders.sql`。フォルダ画面、編集画面のフォルダ欄、フォルダの作成と色変更、未分類の絞り込み、バックアップ対応）
- 2026-12-27: 画面を Apple Human Interface Guidelines に沿って再設計

## フェーズ

- [x] Phase 1: レシピの管理と URL 取り込み（JSON-LD）・テキスト貼り付け解析／献立の週表示／買い物リスト（再生成時の引き継ぎあり）／材料辞書／JSON のエクスポートと復元／PWA
- [ ] Phase 1.5: レピモからの移行（移行用 JSON のインポート、URL の一括取り込み、テキストの一括取り込み、移行結果レポート）
- [ ] Phase 2: 月表示、週のコピー、評価・履歴の充実
- [ ] Phase 3: 相談のうえで
