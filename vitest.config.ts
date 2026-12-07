import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    /*
     * uv (Schemathesis) の要る記事の例のテストは、npm run test:snippets:uv (vitest.uv.config.ts) でだけ回す。
     * exclude を書くと、Vitest は既定の除外に足すのでなく置き換えるので、既定の除外 (node_modules など) に足す。
     */
    exclude: [...configDefaults.exclude, 'test/snippets-uv.test.ts'],
    /*
     * 期待値のファイル (.out) が無いときに書き出さず、失敗にする。書き出すのは -u を付けたときだけにする。
     * 指定しないと、CI でない手元の実行では、無いファイルを黙って書き出して通る。
     */
    update: 'none',
    // snippets のテストは記事と同じ固定のポートでサーバーを起動するので、テストのファイルを並列に走らせない。
    fileParallelism: false,
    // it.each の名前に差し込む値 (落ちる例のパス) を切り詰めない。既定の 40 文字では、どの落ちる例が落ちたかが名前から分からない。
    taskTitleValueFormatTruncate: 0,
  },
});
