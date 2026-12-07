# rest-api-order

[REST API 設計・実装ガイド](https://notes.rewheel.dev/docs/rest-api/) のサンプルリポジトリです。EC サイトの注文 API を、要件・ドメインモデル・OpenAPI の仕様・モックの順に作り、ガイドの第 2 部から TypeScript で実装します。

このサンプルリポジトリには、章ごとに tag を付けています。tag `rest-NN` は、第 NN 章まで読んだ時点のサンプルリポジトリです。公開の後に直したときは、直した章と、その直しを含む後の章に `rest-NN-r2` を付けます (もう一度直したら `rest-NN-r3`、以後も番号を 1 つずつ増やします)。同じ章に r の付いた tag があるときは、番号のいちばん大きい tag が、その章の今の状態です。

## 構成

| パス | 中身 |
| --- | --- |
| `docs/requirements/` | 要件 (ストーリーと受け入れ条件・ユースケース・機能でない要件・1 周目に入れないもの) |
| `docs/model/` | モデルの記録 (イベントストーミングのボードと、ホットスポットで決めたこと。ドメインモデルの集約・不変条件・クラス図・値オブジェクトの型) |
| `docs/api-design/` | API の設計の記録 (エンドポイントの一覧と、ユースケースから操作までの対応表、JSON の表現の決まり、誤りの応答の決まり、それらの規約の守り方を並べたガイドライン) |
| `docs/glossary.yaml` | 用語集 (文書で使う語・コードの名前・使わない語) |
| `openapi/` | 注文 API の仕様 (OpenAPI 3.1)。`docs/api-design/` の決まりを写したもの。入口の `openapi.yaml` から、パスごとの `paths/` と部品の `components/` を指す。ほかの道具 (型の生成を含む) とアプリには `npm run bundle` で `dist/openapi.yaml` に束ねて渡す |
| `redocly.yaml` | 仕様の lint (Redocly CLI) の規則 |
| `examples/domain/` | ドメインモデルの例 (消費税額の計算例) |
| `examples/orders/` | 注文の表現の例 (注文するのリクエストと、注文の表現) |
| `examples/problems/` | 誤りの応答の本文の例 (問題の型の表の行ごとに 1 つ) |
| `tools/echo-server/` | 受け取ったリクエストを、そのまま JSON で返すサーバー (第 2 章) |
| `tools/product-server/` | 商品を ID と名前だけで持つ、手書きのサーバー。リソースの URL と RPC 風の口 (`/rpc`) を持つ (第 3 章・第 7 章) |
| `tools/swagger-ui/` | 注文 API の仕様を Swagger UI で読むための配信のサーバー (第 11 章)。配る仕様の servers にモックを足し (`spec-for-browser.ts`)、Try it out からモックへ送れるようにする (第 13 章) |
| `tools/schemathesis/` | 仕様との照合に使う Schemathesis (`st`) の Python の環境 (第 20 章)。`pyproject.toml` が版を `4.35.0` に、`uv.lock` が依存の版を、`.python-version` が Python の版を固める。uv がこれに従って入れる |
| `tools/test-spec.ts` | `npm run test:spec` の本体 (第 20 章)。注文 API のアプリを `http://127.0.0.1:3907` で起動し、Schemathesis で仕様と照らし合わせてから、アプリを止める。終了コードは Schemathesis のもの |
| `schemathesis.toml` | Schemathesis の設定 (第 20 章)。注文するの positive_data_acceptance の期待に 400 を足し、run ごとに前の run の観察を持ち越さない |
| `bruno/` | 受け入れ条件を 1 つずつリクエストにした Bruno のコレクション (OpenCollection YAML、第 13 章)。環境は、記事の例を返すモック向けの `mock` と、実装したアプリ向けの `local` (第 20 章)。モックで確かめられない受け入れ条件のリクエストには tag `server` を付け、モックへは回さない |
| `app/` | 注文 API のアプリ (Fastify と fastify-openapi-glue、第 14 章から)。`app.ts` がアプリを作り依存を組み立てる関数、`server.ts` が起動の入口 (メモリ上のリポジトリに受け入れ条件の前提の商品と在庫を入れて起動する)、`validation.ts` が仕様のスキーマで確かめる検証器 (アプリのリクエストの検証とテストの応答の検証が使う) と、本文のスキーマに無いメディアタイプを 415 で断る hook (第 15 章)、`http-errors.ts` が失敗を誤りの応答 (問題の詳細) に写す処理と成功の応答の charset を外す hook、`negotiation.ts` が `Accept` の判定 (第 19 章)。`domain/` は値オブジェクト・ID のブランド型・業務の失敗を値で返す Result の型 (第 16 章) と、注文の集約 (注文・注文明細) と在庫の集約 (第 17 章) と商品 (第 18 章)。`application/` はアプリケーションサービスと、リポジトリと、注文するを 1 つの単位で流す境界の interface、`infrastructure/` はそのメモリ上の実装と受け入れ条件の前提の商品と在庫、`handlers/` はハンドラのクラスと、仕様の型とドメインのクラスの変換 (第 18 章) と、問題の詳細の本文を作る部品 (第 19 章)。層どうしの依存の向きは `test/layers.test.ts` が確かめる。`generated/` は仕様から作る型の置き場で、`.gitignore` に入れて git で追跡しない (`npm run generate` で作る) |
| `docs/getting-started.md` | 注文 API を使ってアプリを作る人が、モックを起動して呼ぶまでの手順と、受け入れ条件をモックで確かめられるかの表 |
| `docs/testing.md` | テストの分担 (何をどのテストで確かめ、なぜそう分けるか) の表 (第 20 章) |
| `test/acceptance.test.ts` | 受け入れ条件のテスト。受け入れ条件の Then と And の文ごとに、実装したアプリに HTTP (inject) で送った応答か、テストのアプリに渡したリポジトリ (在庫と注文) を確かめる (第 20 章) |
| `test/requirements.test.ts` | 受け入れ条件の文書と、受け入れ条件のテストの名前 (注釈にしたテストは数えない) がそろっていて、Given が引く受け入れ条件が見出しにあることを確かめるテスト |
| `test/glossary.test.ts` | `docs/` の文書と仕様とアプリのコード (`app/`) に、用語集の使わない語が無く、lint の規則が用語集の使わない語をどれも探すことを確かめるテスト |
| `test/tax-calculation.test.ts` | 消費税額の計算例が、ドメインモデルの求め方と合っていることを確かめるテスト |
| `test/operations.test.ts` | ユースケースから操作までの対応表が、要件・モデル・エンドポイントの文書と食い違わず、集約のメソッドがアプリのドメインのクラスにあることを確かめるテスト |
| `test/representation.test.ts` | 注文の表現の例が、表現の決まりのキーの表と値の形と注文明細の決まりに合い、ドメインモデルの計算例と同じ金額を持つことを確かめるテスト |
| `test/problems.test.ts` | 誤りの応答の問題の型の表と例が 1 対 1 で、例が表と拡張メンバーの決まりに合い、ユースケースの別の流れがどれも失敗の一覧にあることを確かめるテスト |
| `test/openapi.test.ts` | 仕様の操作・キー・名前付きの例が、対応表・表現の決まり・例のファイルと食い違わず、名前付きの例が仕様のスキーマに合い、スキーマを指す `$ref` の隣に `description` のほかのキーワードが無いことを確かめるテスト |
| `test/lint.test.ts` | lint の規則が、規則の名前のディレクトリに置いた落ちる例 (`test/fixtures/lint/`) でその規則だけを報告し、土台の仕様には何も報告しないことを確かめるテスト |
| `test/guidelines.test.ts` | ガイドラインの守り方の列が、lint の落ちる例と、実在するテストを指すことを確かめるテスト |
| `test/bruno.test.ts` | Bruno のコレクションが、受け入れ条件の文書と、始めるための手順の受け入れ条件の表にそろっていて (どの受け入れ条件にもリクエストがあり、tag `server` は表がモックへ回さないとしたものにだけ付き、`bruno:mock` がそれを除く)、例の商品 ID の表の商品 ID が例と前提の商品に合い、環境の送り先のポートが、`mock` は記事の例を返すモックの、`local` は実装したアプリのポートで、値を作るモックへ送ると届いた上で assert で落ちることを確かめるテスト |
| `test/swagger-ui.test.ts` | Swagger UI の配信のサーバーが配る仕様の servers の先頭が、記事の例のモックを指すことを確かめるテスト |
| `test/snippets/` | 記事に載せた curl とコマンドと、その結果の期待値。`servers.json` は、例が使うサーバーと、uv の要る例 (`uv`) を並べる |
| `test/snippets.test.ts` | `test/snippets/` の curl とコマンドを実行し、出力を期待値と比べるテスト。uv の要る例は飛ばす |
| `test/snippets-uv.test.ts` | uv の要る例 (第 20 章の `npm run test:spec`) だけを回し、出力を期待値と比べるテスト。`npm run test:snippets:uv` (`vitest.uv.config.ts`) で回し、`npm run verify` は回さない |
| `test/snippets-wiring.test.ts` | uv の要る例を回す道筋 (CI の job `spec` → `npm run test:snippets:uv` → `vitest.uv.config.ts` → `test/snippets-uv.test.ts`) がつながっていて、既定の設定がそのファイルを外し、`servers.json` の `uv` が `.cmd` と食い違わないことを確かめるテスト |
| `test/support/` | 上のテストが使う処理 (記事の例の実行と比較、仕様の読み込みとスキーマでの検証、Redocly CLI の呼び出しと lint の落ちる例の回し方、文書の表の読み方、応答の検証を足したテストのアプリの作り方、表現の決まりの注文 ID の形、商品と在庫を入れたメモリ上のリポジトリの依存の作り方、アプリのログを集める出し先)。記事の例の実行と比較は、サーバーの起動と停止 (`snippets.ts`。`tools/test-spec.ts` も使う) と、例を 1 つ回して比べる処理 (`run-example.ts`) に分ける |
| `test/harness.test.ts` | 実行と比較の処理のテスト (`test/fixtures/` の試しのファイルを使う) |
| `test/tools.test.ts` | `tools/` のサーバーが、本文を受け取る途中で切れたリクエストの後も応答することと、商品のサーバーが受け付けるリクエストの対象と `Content-Type` の形を確かめるテスト |
| `test/validation.test.ts` | アプリが、リクエストを仕様のスキーマで確かめ (知らないキー・型の違う値・連絡先メールアドレスの形と長さ・誤りは最初の 1 つだけ)、本文のスキーマに無いメディアタイプを 415 で断ることと、テストのアプリが仕様から外れた成功の応答を 500 にし、応答の検証が無いと直列化が変えられる値の型を変えて返すこと (どちらの 500 も、ログに残った例外で見分ける) を確かめるテスト |
| `test/failures.test.ts` | 失敗の一覧の行ごとに、アプリが一覧のステータスコードと問題の型の問題の詳細を返し (HTTP のパーサの段は実際の HTTP で、ヘッダの時間切れはソケットに書く処理を偽のソケットで呼んで)、確かめる順・405 の `Allow`・HEAD と OPTIONS・`pointer` と `detail`・`productIds` の並び・パスの注文 ID の比べ方・要求行のパスの読み方 (absolute-form・クエリ・`#`) と URI として読めない absolute-form の 400・`charset`・500 の追跡 ID とログを守ることと、問題の詳細の本文の作り方が問題の型の表と例と同じであることを確かめるテスト |
| `test/negotiation.test.ts` | `Accept` の判定が、表現の決まりの境目 (最も具体的な範囲・`q`・パラメータ・読めない値) のとおりであることを確かめるテスト |
| `test/app.test.ts` | アプリを listen せずに inject で呼んで応答を確かめ (応答の検証を足したアプリで、応答も仕様で確かめる)、ハンドラのクラスのメソッドが対応表と仕様の operationId とそろうことと、仕様の操作ごとのルートがあることと、注文して確かめられることと、注文するの失敗と注文が無いことのステータスコードと問題の型と、注文明細の上限の 100 と 101 の境目と、在庫が 1 の商品への同時の 2 つの注文の片方だけを受け付けることと、束ねていない仕様を渡すとアプリを作る関数が落ちることを確かめるテスト |
| `test/server.test.ts` | 起動の入口 (`app/server.ts`) が、環境変数 `ORDER_API_PORT` が 1〜65535 の整数でなければ、誤りの文を出して終了コード 1 で終わることを確かめるテスト |
| `test/order-service.test.ts` | アプリケーションサービスが、メモリ上のリポジトリと決めた時計と注文 ID で、受け入れ条件の注文を作って在庫を減らし、重なり・登録されていない商品・在庫不足を確かめる順に返して何も保存せず、合計が金額で表せない注文を保存せず、同時の注文を 1 つずつ流し、注文日時と注文 ID を境界の中で読み、注文が無いことを返すことを確かめるテスト |
| `test/transaction-boundary.test.ts` | 境界のメモリ上の実装が、単位を届いた順に前の単位が終わってから流し、前の単位が例外で終わっても次を流すことを確かめるテスト |
| `test/catalog.test.ts` | 起動のときに入れる前提の商品と在庫が、受け入れ条件の前提の表と例の商品 ID の表とそろい、入れる関数が在庫と価格の積の和が 2 の 53 乗以上の登録を断ることを確かめるテスト |
| `test/layers.test.ts` | `app/` の層どうしの依存の向き (ドメイン・アプリケーションサービス・メモリ上の実装・ハンドラ) と、ドメインとアプリケーションサービスが npm のパッケージを import しないことと、層の表に無いディレクトリに `.ts` のファイルが無いことを確かめるテスト |
| `test/value-objects.test.ts` | 値オブジェクトと ID が、決まりに合う値でだけ作れ、値で等しさを比べ、インスタンスが列挙できる自分のプロパティを持たないことと、数量・金額・税率・商品 ID・連絡先メールアドレスが、当てた値と形の範囲で仕様のスキーマと同じ値を通して同じ値を断る (数量は、仕様が断る 0 も通す) ことと、金額の足し算と数量を掛けた額が 2 の 53 乗以上を断ることと、注文 ID の `of` が仕様の通す文字列をすべて通し、作った注文 ID が表現の決まりの形で、同じミリ秒の中で作った順に並ぶとは限らないことを確かめるテスト |
| `test/result.test.ts` | Result を作る関数が、成功と失敗を分けて読める値を返すことを確かめるテスト |
| `test/order.test.ts` | 注文の集約が、不変条件と注文日時が日時であることを作るときに確かめ (誤りの文に連絡先メールアドレスを入れない)、渡した値を外から変えられない形で持ち、合計と消費税額を、消費税額の計算例と同じ額に、合計 × 税率が 2 の 53 乗を超えても正確に求め、2 の 53 乗以上になる合計を断ることを確かめるテスト |
| `test/inventory.test.ts` | 在庫の集約の引き当てが、足りれば引き当てた後の在庫を、足りなければ在庫不足を返し、どちらでも元の在庫を変えないことを確かめるテスト |
| `test/domain.types.ts` | 型の検査だけが確かめる書き方 (注文 ID と商品 ID を取り違える・値オブジェクトと集約を外から new する・読み取りだけの値に代入する・数量と金額を取り違える・クラスの外で作ったオブジェクトを値オブジェクトとして渡す・Result を確かめずに読む・注文明細の引数を取り違える・読んだ注文明細の並びに要素を足す・失敗の種類を足して分ける側の case を書き忘れる) が、型の誤りになることを確かめるファイル。Vitest は走らせず、`npm run typecheck` が検査する |

## 動かすのに要るもの

- Node.js 26 の 26.1.0 以上 (`.nvmrc` には `26` と書いてあり、下限の 26.1.0 は `package.json` の `engines` に書いてあります。注文 ID を作るのに、26.1.0 で足された `crypto.randomUUIDv7` を使います。npm の文書では、`engine-strict` を設定していなければ `engines` は助言だけです。npm 11.20.0 で、`engines` に合わない Node.js から `npm ci` を流すと、警告 (`EBADENGINE`) を出して進みました。`crypto.randomUUIDv7` の無い Node.js 24.15.0 で `npm test` を流すと、注文 ID を作るテストが `TypeError: randomUUIDv7 is not a function` で落ちました。アプリの起動の入口も注文 ID を作るモジュールを読むので、`npm run start` は、仕様を束ねた後、listen の前に `SyntaxError: The requested module 'node:crypto' does not provide an export named 'randomUUIDv7'` で止まりました)
- curl
- bash と find と ps (テストが使います)。macOS と Linux のシェルで動かします。Windows では WSL の中で動かしてください
- uv (`npm run test:spec` と `npm run test:snippets:uv` が使います。`npm run verify` には要りません)。Schemathesis と Python は、uv が `tools/schemathesis/` の lock と `.python-version` に従って入れます

## 取り出し方

```bash
git clone https://github.com/rasshii/rest-api-order.git
cd rest-api-order

# 章の tag の一覧
git tag --list 'rest-*'

# 読み終えた章の tag に切り替える (この例は第 2 章。r の付いた tag があれば、番号のいちばん大きいもの)
git switch --detach rest-02-r2
```

`--detach` は、branch ではなく tag の指す commit をそのまま取り出す指定です。そこから手を加えるときは、`git switch -c <branch の名前>` で branch を作ってください。

## 動かし方

```bash
npm ci

# 仕様から型を app/generated/ に作る (npm run typecheck と verify は、型の検査の前にこれを回す)
npm run generate

# 型の検査とテストと仕様の lint
npm run verify

# 仕様の lint だけを回す
npm run lint

# 分けた仕様を dist/openapi.yaml に束ねる
npm run bundle

# 仕様を Swagger UI で読む (http://localhost:3903)。起動の前に束ねる
npm run docs:swagger

# 仕様の例を返すモックを http://127.0.0.1:3904 で起動する。起動の前に束ねる
npm run mock

# 応答の値を仕様のスキーマから毎回作るモックを http://127.0.0.1:3905 で起動する
npm run mock:dynamic

# Bruno のコレクション (bruno/) を、起動したモックへ送って確かめる (tag server のリクエストは除く)
npm run bruno:mock

# Bruno のコレクションのすべてのリクエストを、起動したアプリ (http://127.0.0.1:3906) へ送って確かめる
npm run bruno:local

# 仕様の文書 (Redoc) を dist/docs/index.html に作る
npm run docs:build

# 注文 API のアプリを http://127.0.0.1:3906 で起動する。起動の前に束ねる
npm run start

# 仕様との照合: アプリを http://127.0.0.1:3907 で起動し、Schemathesis で仕様と照らし合わせて、アプリを止める (uv が要る)
npm run test:spec

# 記事の npm run test:spec の例を回し、出力を記事の期待値と比べる (uv が要る。CI の job spec が回す)
npm run test:snippets:uv
```

`openapi/` の仕様を直したら、`npm run bundle` を回してから Swagger UI を読み込み直してください。`dist/` は git で追跡しない、束ねた出力の置き場です。

`app/generated/` も、`.gitignore` に入れて git で追跡しない、仕様から作る型の置き場です。`npm ci` の直後には無いので、アプリのコードを型つきで読む前に `npm run generate` を回してください。仕様を直した後に回し直すと、型が今の仕様にそろいます。

アプリには、まだ認証がありません。注文 ID を知っていれば、だれでもその注文 (連絡先メールアドレスを含む) を読めます。手元の `127.0.0.1` でだけ動かし、ほかの機械から届く場所では動かさないでください。

テストは、記事と同じポートでサーバーを起動します。同じポートで別のサーバーが動いていると、テストは失敗にして止まります。`npm run test:spec` は 3907 を使い、読者が `npm run start` で起動したアプリ (3906) と在庫を分けます。

依存のパッケージ (swagger-ui-dist など) には、`npm ci` のときに利用の統計を scarf.sh へ送る `@scarf/scarf` が入っています。`package.json` の `scarfSettings` で、送らない設定にしています。

## ライセンス

[MIT](LICENSE)
