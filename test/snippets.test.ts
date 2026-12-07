/*
 * 記事に載せた curl とコマンドを実行し、出力を test/snippets/ の期待値と比べる。
 * 記事の側の照合 (記事のフェンスと、このディレクトリのファイルが同じ中身か) は、ガイドの書き手の側のスクリプトが行う。
 * uv (Schemathesis) の要る例 (servers.json の uv) は、ここでは飛ばし、test/snippets-uv.test.ts (npm run test:snippets:uv) が回す。
 * 例を回して比べる処理は support/run-example.ts にあり、uv の例のテストと同じものを使う。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect, it } from 'vitest';
import { ExampleRunner, exampleTimeoutMs } from './support/run-example.ts';
import {
  commandsWithoutCmd,
  countWithFind,
  listSnippets,
  partitionSnippets,
  readServersFile,
  repeatedPorts,
  serverEntriesWithoutFile,
  serverFilesWithoutEntry,
  valueServerProblems,
} from './support/snippets.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = fileURLToPath(new URL('./snippets/', import.meta.url));
const servers = readServersFile(dir);
const { regular, uv } = partitionSnippets(listSnippets(dir), servers.uv);
const runner = new ExampleRunner(servers, dir, root);

afterAll(() => runner.stopAll(), 60_000);

/*
 * 例は describe で包まず、ファイルの直下に置く。Vitest は test が 0 件の describe を失敗にするので、
 * 例が 1 つも無い章の tag でも、このファイルが下の件数のテストだけで通るようにする。
 */
for (const snippet of regular) {
  it(snippet.name, ({ task }) => runner.run(snippet, task.meta), exampleTimeoutMs);
}
for (const snippet of uv) {
  // uv の例は、飛ばした例として名前だけを出す (npm run test:snippets:uv が回す)。
  it.skip(snippet.name, () => {});
}

it('servers.json の spec は、値を作るモック (prism mock --dynamic) にだけ書いてある', () => {
  const scripts = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;
  const commandOf = (name: string) => readFileSync(join(dir, `${name}.server`), 'utf8');
  expect(valueServerProblems(servers, commandOf, scripts)).toEqual([]);
});

/*
 * servers.json と snippets のファイルの食い違いは、確かめごとに it を分ける (どの確かめで落ちたかを it の名前で読むため)。
 * uv の名前の確かめは、サーバーを起こさない test/snippets-wiring.test.ts にある。
 */
it('.server のファイルの名前は、すべて servers.json の servers にある', () => {
  expect(serverFilesWithoutEntry(dir, servers)).toEqual([]);
});

it('servers.json の servers の名前には、すべて .server のファイルがある', () => {
  expect(serverEntriesWithoutFile(dir, servers)).toEqual([]);
});

it('servers.json の commands の名前には、すべて .cmd のファイルがある', () => {
  expect(commandsWithoutCmd(dir, servers)).toEqual([]);
});

it('servers.json の servers のポートが重ならない', () => {
  expect(repeatedPorts(servers)).toEqual([]);
});

it('snippets のファイルを、飛ばした uv の例を足してすべて数えた (走った数 + uv の数 = find で数えた数)', () => {
  expect(runner.ran.size + servers.uv.length).toBe(countWithFind(dir));
});

it('servers.json のサーバーをすべて起動した', () => {
  expect([...runner.started].sort()).toEqual(Object.keys(servers.servers).sort());
});

it('値を作るサーバーには、そこへ送って本文をスキーマで確かめた例が 1 つ以上ある', () => {
  // 例の送り先を、例を返すサーバーに取り違えると落ちる。
  const valueServers = Object.entries(servers.servers).flatMap(([name, spec]) => (spec.spec === undefined ? [] : [name]));
  expect([...runner.schemaChecked].sort()).toEqual(valueServers.sort());
});
