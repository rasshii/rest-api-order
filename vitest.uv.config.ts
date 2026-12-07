import { defineConfig } from 'vitest/config';

/*
 * uv (Schemathesis) の要る記事の例 (test/snippets/servers.json の uv) だけを回す設定。npm run test:snippets:uv から使う。
 * 既定の設定 (vitest.config.ts) はこのファイルを外す。既定の設定を読み込んで合わせると、その exclude で uv の例のファイルが
 * 外れるので、要る値をここにも書く。
 */
export default defineConfig({
  test: {
    include: ['test/snippets-uv.test.ts'],
    // 期待値のファイル (.out) が無いときに書き出さず、失敗にする。書き出すのは -u を付けたときだけにする。
    update: 'none',
    fileParallelism: false,
    taskTitleValueFormatTruncate: 0,
  },
});
