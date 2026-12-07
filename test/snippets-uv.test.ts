/*
 * uv (Schemathesis) の要る記事の例 (servers.json の uv) だけを回し、出力を test/snippets/ の期待値と比べる。
 * npm run test:snippets:uv (vitest.uv.config.ts) が回す。既定の設定 (npm run verify) はこのファイルを外す。
 * どちらで回すかは、回すファイルだけで決まる (CI の spec の job とこの設定の結び付きは test/snippets-wiring.test.ts が確かめる)。
 */
import { fileURLToPath } from 'node:url';
import { afterAll, expect, it } from 'vitest';
import { ExampleRunner, exampleTimeoutMs } from './support/run-example.ts';
import { listSnippets, partitionSnippets, readServersFile } from './support/snippets.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = fileURLToPath(new URL('./snippets/', import.meta.url));
const servers = readServersFile(dir);
const { uv } = partitionSnippets(listSnippets(dir), servers.uv);
const runner = new ExampleRunner(servers, dir, root);

afterAll(() => runner.stopAll(), 60_000);

for (const snippet of uv) {
  it(snippet.name, ({ task }) => runner.run(snippet, task.meta), exampleTimeoutMs);
}

it('回した例の名前の集まりが、servers.json の uv の名前の集まりと同じ', () => {
  expect([...runner.ran].sort()).toEqual([...new Set(servers.uv)].sort());
});

it('servers.json の uv に名前が 1 つ以上ある', () => {
  // uv が空だと、上の it は 0 と 0 で一致して通り、CI の spec の job が st を回さずに green になる。
  expect(servers.uv.length).toBeGreaterThan(0);
});
