# テストの分担

注文 API のテストを、何を確かめるかで分けた表です。分けるのは、確かめたいことごとに、それが見える一番小さい単位で確かめるためです。小さい単位のテストは速く、落ちたときに原因の場所が狭く分かります。

## 分担の表

| 分け | 確かめるもの | テスト | そう分ける理由 |
| --- | --- | --- | --- |
| ドメイン | 値オブジェクト・集約・引き当て・Accept の判定の決まりと、その境目 | `test/value-objects.test.ts`・`order.test.ts`・`inventory.test.ts`・`result.test.ts`・`negotiation.test.ts` | 決まりの境目は、HTTP や保存の形に依らない。HTTP を通さずに、境目の値を速く多く当てられる |
| アプリケーションサービス | 注文するの手順 (確かめる順・在庫を変えない失敗)・同時の注文・境界・起動のときに入れる商品と在庫 | `order-service.test.ts`・`transaction-boundary.test.ts`・`catalog.test.ts` | 層をまたぐ手順は、メモリ上のリポジトリと決めた時計と注文 ID で、HTTP を通さずに確かめられる |
| HTTP | ルート・リクエストの検証・失敗を問題の詳細に写す処理・応答が仕様に合うこと | `app.test.ts`・`validation.test.ts`・`failures.test.ts` | ステータスコード・ヘッダ・問題の詳細の形は、HTTP でしか見えない。inject で呼び、パーサの段の失敗は実際の HTTP で呼ぶ |
| 起動の入口 | 環境変数のポートが 1〜65535 の整数でなければ、誤りの文を出して終了コード 1 で終わること | `server.test.ts` | `app/server.ts` は読み込むと待ち受けるので、子のプロセスで起こして止まり方を見る |
| 受け入れ条件 | `docs/requirements/stories.md` の受け入れ条件 (Then と And の文ごと) | `acceptance.test.ts` (名前の対応は `requirements.test.ts`) | 要件の言葉の単位で、実装が受け入れ条件を満たすかを見る。在庫の変化は 1 周目の API で読めないので、テストのアプリに渡したリポジトリから読む |
| 仕様との照合 | 実装の応答が仕様に合うこと。仕様から作った要求 (手で書かない値の組合せ・仕様に無いメソッド) で確かめる | `npm run test:spec` (Schemathesis。設定は `schemathesis.toml`) | 手で書いたテストの外の要求を、仕様から作って当てる。uv と Python が要るので `npm run verify` には入れず、CI の別の job で回す |
| 文書と仕様の突き合わせ | 要件・モデル・対応表・仕様・例・誤りの決まり・用語集・ガイドライン・lint の規則・Bruno のコレクションが、互いに食い違わないこと | `requirements.test.ts`・`operations.test.ts`・`openapi.test.ts`・`problems.test.ts`・`representation.test.ts`・`tax-calculation.test.ts`・`glossary.test.ts`・`guidelines.test.ts`・`lint.test.ts`・`bruno.test.ts` | 同じことを文書と仕様とコードに書くので、片方だけを直したときに気づけるようにする |
| 記事の例 | ガイドの記事に載せた curl とコマンドが、そのまま動いて記事の出力になること | `snippets.test.ts` (実行と比べる処理は `harness.test.ts`)・`snippets-uv.test.ts` (uv の要る例。`npm run test:snippets:uv`)・`snippets-wiring.test.ts` (uv の要る例を CI で回す道筋) | 記事は読者が手で打つので、記事の例を本物の curl とシェルで回す |
| 記事で動かす道具 | 記事で動かすサーバー (`tools/`) の、記事の例では通らない振る舞い | `tools.test.ts`・`swagger-ui.test.ts` | 読者は記事の例のほかにも、curl を途中で止めたり、Swagger UI の Try it out から送ったりする。記事の例を回すだけでは、その振る舞いを通らない |
| 層 | `app/` の層どうしの依存の向き | `layers.test.ts` | 依存の向きの決まりは、コードを読むだけでは崩れても気づけない |

`npm run verify` は、型の検査・上の表の Vitest のテスト (`snippets-uv.test.ts` を除く)・仕様の lint を回します。Schemathesis は `npm run test:spec` で回します (uv が要ります)。記事の `npm run test:spec` の例は `npm run test:snippets:uv` で回し、CI の job `spec` がこれを回します。

## Schemathesis と受け入れ条件のテストが見るもの

Schemathesis は、仕様から作った要求を送り、応答が仕様に合うか (ステータスコード・ヘッダ・本文の形) や、サーバーの誤り (5xx) を返さないかなどを確かめます。スキーマに書けない決まり (登録された商品・在庫・同じ商品の重なり) は仕様から分からないので、その決まりのとおりに答えているかは確かめません。決まりを誤った実装が Schemathesis の失敗になるかは、誤りがどんな応答として現れるかと、送った要求に依ります。決まりの誤りは、受け入れ条件のテストが落とします。

反対に、受け入れ条件のテストが送るのは、受け入れ条件の要求だけです。受け入れ条件の文が言うことを、応答か、テストのアプリに渡したリポジトリ (在庫と注文) で確かめます。応答の形は、テストのアプリが仕様のスキーマでも確かめます。仕様に無いメソッドへの答えは HTTP のテストと Schemathesis が、手で書かない値の組合せへの答えは Schemathesis が見ます。
