/*
 * npm run test:spec の本体。注文 API のアプリを 3907 で起動し、Schemathesis (st) で仕様と照らし合わせてから、アプリを止める。
 * 仕様は、npm run test:spec が先に束ねた dist/openapi.yaml を、アプリと st の両方が読む。
 * 3907 で起動するのは、読者が npm run start で起動したアプリ (3906) と在庫を分けるため。
 * st の設定は root の schemathesis.toml に、st とその依存の版は tools/schemathesis/uv.lock に置く。
 * 終了コードは st のもの (仕様に合わない応答があれば 1)。アプリの起動か停止に失敗したときと、st を回せないとき (uv が無い・照合の間にアプリが終わった) は 2、
 * 信号 (Ctrl-C の SIGINT・SIGTERM・端末を閉じたときの SIGHUP) で止めたときは 128 + 信号の番号。
 * アプリの起動と停止は、記事の例のテスト (test/support/snippets.ts) と同じ処理を使う。起動の前にポートの空きを確かめ、
 * 新しいプロセスグループで起動し、止めるときはグループごと止めてポートが空くのを待つ。
 */
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { constants } from 'node:os';
import { fileURLToPath } from 'node:url';
import { assertAlive, specAppPort, startServer, stopServer } from '../test/support/snippets.ts';
import type { RunningServer } from '../test/support/snippets.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const appCommand = `ORDER_API_PORT=${specAppPort} node app/server.ts`;
/** 起動を待つ条件。注文を確かめるに応答が返れば (無い注文の 404 でも)、アプリは待ち受けている。 */
const ready = { http: '/orders/01a194b4-978e-7c3a-9f21-6d4b8e2a1c05' };
/** seed を決めて回す。Schemathesis とその依存の版と CPU の種類が同じなら、毎回同じ要求を送る。 */
const stArgs = ['run', '-q', '--project', 'tools/schemathesis', '--locked', 'st', 'run', 'dist/openapi.yaml', '--url', `http://127.0.0.1:${specAppPort}`, '--seed', '1'];

const aborter = new AbortController();
let received: NodeJS.Signals | undefined;
let st: ChildProcess | undefined;

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => {
    if (received !== undefined) return;
    received = signal;
    console.error(`\n${signal} を受けたので、アプリ (ポート ${specAppPort}) を止めて終わります`);
    aborter.abort();
    // 端末の Ctrl-C なら、st にも同じ信号が届いている。test:spec だけに送られたときのために、st にも送る。
    if (st !== undefined && st.exitCode === null && st.signalCode === null) st.kill(signal);
  });
}

function exitCodeOf(signal: NodeJS.Signals): number {
  return 128 + constants.signals[signal];
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** st を回して、終了コードを返す。st の出力は、そのまま出す。uv が無ければ例外。 */
function runSt(): Promise<number> {
  return new Promise((resolve, reject) => {
    // COLUMNS=80 を渡すのは、st が出力を端末の幅で折り返すため (どの端末で回しても、記事の出力と同じ幅にする)。
    const child = spawn('uv', stArgs, { cwd: root, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, COLUMNS: '80' } });
    st = child;
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve(code ?? (signal === null ? 1 : exitCodeOf(signal))));
  });
}

/** アプリが生きていることを確かめてから st を回し、st の後にもアプリが生きていることを確かめる。 */
async function checkAgainstSpec(server: RunningServer): Promise<number> {
  assertAlive(server);
  const code = await runSt();
  // st の間にアプリが終わっていたら、st の結果はこのアプリでなく、別のものを見ている。
  if (received === undefined) assertAlive(server);
  return code;
}

async function main(): Promise<number> {
  let server: RunningServer;
  try {
    server = await startServer('test-spec-app', { port: specAppPort, ready }, appCommand, root, 30_000, aborter.signal);
  } catch (error) {
    if (received !== undefined) return exitCodeOf(received);
    console.error(`アプリを起動できない: ${messageOf(error)}`);
    return 2;
  }

  let code: number;
  try {
    code = received === undefined ? await checkAgainstSpec(server) : exitCodeOf(received);
    if (received !== undefined) code = exitCodeOf(received);
  } catch (error) {
    console.error(`仕様との照合を回せない: ${messageOf(error)}`);
    code = received === undefined ? 2 : exitCodeOf(received);
  }

  try {
    await stopServer(server);
  } catch (error) {
    console.error(`アプリを止められない: ${messageOf(error)}`);
    if (received === undefined) code = 2;
  }
  return code;
}

process.exit(await main());
