/*
 * 記事の例 1 つ (test/snippets/ の .curl か .cmd) を回し、期待値と比べる処理。
 * 既定のテスト (test/snippets.test.ts) と uv の例のテスト (test/snippets-uv.test.ts) が、同じこの処理を呼ぶ。
 * サーバーの起動と停止は snippets.ts にあり、npm run test:spec (tools/test-spec.ts) もそれを使う。
 * 比べる処理 (expect) をここに分けるのは、test:spec が Vitest を読み込まないようにするため。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import type { TaskMeta } from 'vitest';
import { loadSpec } from './openapi.ts';
import { normalizeOutput } from './replacements.ts';
import { responseChecker } from './response-schema.ts';
import { assertAlive, lastLine, portsOfCurl, runCommand, runCurl, ServerPool, startServer } from './snippets.ts';
import type { RunningServer, ServersFile, Snippet } from './snippets.ts';

/*
 * 例を回した結果を、比べる前に it の meta に置く。Vitest の JSON の報告の it ごとの meta に入るので、
 * 偽の状態の runner は、落ちた理由を Vitest の文の形でなく、この値で読む。
 */
declare module 'vitest' {
  interface TaskMeta {
    /** 回したコマンド (curl を含む) の終了コード。 */
    exitCode?: number;
    /** 置き換えた後の出力。curl は標準出力、コマンドは標準出力と標準エラー出力を出た順にまとめたもの。 */
    output?: string;
    /** どの確かめまで進んだか。exit (終了コード) → out (.out か .status) → schema (仕様のスキーマ) → alive (サーバーが生きている) の順。 */
    stage?: 'exit' | 'out' | 'schema' | 'alive';
  }
}

/**
 * 例 1 つの時間の上限。サーバーの起動を待つ上限 (startServer の 30 秒) とコマンドの上限 (runCommand の 300 秒) と、
 * サーバーを止める待ち (stopServer の 10 秒) を足したものより長くする。Vitest の既定 (5 秒) のままだと、
 * 起動の遅い道具 (npm run を挟むもの) の例が、起動を待つ途中で時間切れになる。
 */
export const exampleTimeoutMs = 360_000;

/**
 * 例を記事の順に回す。サーバーは章ごとに 1 回だけ起動し、その章の例を記事の順に送る。読者は章の初めにサーバーを起動して
 * 記事の順に打つので、状態を変える例 (POST など) の後の結果は、前の例が変えた状態の上で出る。例ごとに起動し直すと、
 * その結果が読者の手元と食い違う。記事の順は名前の順 (ch<章>-<順>-<内容>) で、listSnippets がその順に並べる。
 */
export class ExampleRunner {
  /** 回した例の名前 (落ちた例も含む)。 */
  readonly ran = new Set<string>();
  /** 起動したサーバーの名前。 */
  readonly started = new Set<string>();
  /** 例の応答を仕様のスキーマで確かめた、値を作るサーバーの名前。 */
  readonly schemaChecked = new Set<string>();
  readonly #servers: ServersFile;
  readonly #dir: string;
  readonly #root: string;
  readonly #running: ServerPool;
  readonly #checkers = new Map<string, ReturnType<typeof responseChecker>>();
  #runningChapter = '';

  constructor(servers: ServersFile, dir: string, root: string) {
    this.#servers = servers;
    this.#dir = dir;
    this.#root = root;
    this.#running = new ServerPool((name) => startServer(name, servers.servers[name], readFileSync(join(dir, `${name}.server`), 'utf8'), root));
  }

  stopAll(): Promise<void> {
    return this.#running.stopAll();
  }

  /** 例を 1 つ回して比べる。結果は、比べる前に meta に置く。 */
  async run(snippet: Snippet, meta: TaskMeta): Promise<void> {
    this.ran.add(snippet.name);
    const chapter = snippet.name.slice(0, 'chNN'.length);
    if (chapter !== this.#runningChapter) {
      await this.stopAll();
      this.#runningChapter = chapter;
    }
    const content = readFileSync(snippet.file, 'utf8');
    const outPath = join(this.#dir, `${snippet.name}.out`);
    const used: RunningServer[] = [];
    for (const name of this.#serversFor(snippet.name, snippet.kind, content)) {
      if (!this.#running.has(name)) this.started.add(name);
      used.push(await this.#running.get(name));
    }

    if (snippet.kind === 'request') {
      const statusPath = join(this.#dir, `${snippet.name}.status`);
      const hasOut = existsSync(outPath);
      const hasStatus = existsSync(statusPath);
      if (hasOut === hasStatus) {
        throw new Error(`${snippet.name} は .out と .status のどちらか 1 つを置く (今は ${hasOut ? '両方ある' : 'どちらも無い'})`);
      }
      const specs = used.flatMap((server) => (server.spec.spec === undefined ? [] : [server.spec.spec]));
      if (specs.length > 0 && hasOut) {
        throw new Error(`${snippet.name} は値を作るサーバーへの例なので、.out でなく .status を置く`);
      }
      const result = runCurl(content, this.#root);
      const stdout = normalizeOutput(result.stdout);
      Object.assign(meta, { exitCode: result.status, output: stdout, stage: 'exit' });
      expect(result.status, 'curl の終了コード').toBe(0);
      meta.stage = 'out';
      if (hasStatus) {
        expect(lastLine(stdout)).toBe(readFileSync(statusPath, 'utf8').trim());
      } else {
        await expect(stdout).toMatchFileSnapshot(outPath);
      }
      meta.stage = 'schema';
      for (const server of used) {
        if (server.spec.spec === undefined) continue;
        expect(this.#checkerFor(server.spec.spec)(content, result.stdout), `${snippet.name} の応答を ${server.spec.spec} のスキーマで確かめた食い違い`).toEqual([]);
        this.schemaChecked.add(server.name);
      }
    } else {
      const exitPath = join(this.#dir, `${snippet.name}.exit`);
      const expectedExit = existsSync(exitPath) ? Number(readFileSync(exitPath, 'utf8').trim()) : 0;
      const result = runCommand(content, this.#root);
      const output = normalizeOutput(result.output);
      Object.assign(meta, { exitCode: result.status, output, stage: 'exit' });
      expect(result.status, `${snippet.name} の終了コード\n${result.output}`).toBe(expectedExit);
      meta.stage = 'out';
      if (existsSync(outPath)) {
        await expect(output).toMatchFileSnapshot(outPath);
      }
    }

    meta.stage = 'alive';
    for (const server of used) assertAlive(server);
  }

  /** 例が使うサーバーの名前。curl は URL のポートで、command は servers.json の commands で決める。 */
  #serversFor(name: string, kind: 'request' | 'command', content: string): string[] {
    if (kind === 'command') return this.#servers.commands[name] ?? [];
    return portsOfCurl(content).map((port) => {
      const found = Object.entries(this.#servers.servers).find(([, spec]) => spec.port === port);
      if (found === undefined) throw new Error(`${name} が接続するポート ${port} のサーバーが servers.json に無い`);
      return found[0];
    });
  }

  /** 値を作るサーバーの応答を確かめる関数を、仕様の入口ごとに 1 度だけ作る。仕様はテストの中で束ねて読む (dist/ は読まない)。 */
  #checkerFor(entry: string): ReturnType<typeof responseChecker> {
    let checker = this.#checkers.get(entry);
    if (checker === undefined) {
      checker = responseChecker(loadSpec(entry));
      this.#checkers.set(entry, checker);
    }
    return checker;
  }
}
