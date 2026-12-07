/*
 * snippets のテストが使う、実行と比較の処理のテスト。試しのファイル (test/fixtures/) で、正しい入力で通ることと、
 * 期待と違う入力で落ちること (違いを返すこと) の両方を確かめる。
 * 試しのファイルを test/snippets/ に置かないのは、記事のどの例にも当たらないファイルとして、
 * ガイドの側の照合が失敗にするため。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TaskMeta } from 'vitest';
import { baseFixture, fixtureDir } from './support/lint.ts';
import { loadSpec } from './support/openapi.ts';
import { normalizeOutput } from './support/replacements.ts';
import { parseCurlRequest, parseCurlResponse, responseChecker } from './support/response-schema.ts';
import { ExampleRunner } from './support/run-example.ts';
import type { RunningServer } from './support/snippets.ts';
import {
  assertAlive,
  assertPortFree,
  commandUsesUv,
  countWithFind,
  curlUserAgent,
  findServersFileProblems,
  lastLine,
  listSnippets,
  groupMembers,
  liveGroupMembers,
  partitionSnippets,
  portsOfCurl,
  repeatedUvNames,
  signalGroup,
  readServersFile,
  runCommand,
  runCurl,
  ServerPool,
  startServer,
  stopServer,
  uvCommandsOutsideList,
  uvNamesInCommands,
  uvNamesWithoutCmd,
  valueServerProblems,
} from './support/snippets.ts';

/** bash -c <script> を新しいプロセスグループで起こし、そのグループの ID (先頭の PID) を返す。 */
function spawnGroup(script: string): number {
  const child = spawn('bash', ['-c', script], { detached: true, stdio: 'ignore' });
  if (child.pid === undefined) throw new Error(`起動できない: ${script}`);
  return child.pid;
}

/** イベントループに戻らずに、条件が成り立つまで (最長 timeoutMs) 待つ。Node が子を回収しないように、同期で待つ。 */
function waitSync(condition: () => boolean, timeoutMs = 5_000): boolean {
  const cell = new Int32Array(new SharedArrayBuffer(4));
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) return false;
    Atomics.wait(cell, 0, 0, 50);
  }
  return true;
}

const root = fileURLToPath(new URL('..', import.meta.url));
const fixtures = fileURLToPath(new URL('./fixtures/snippets/', import.meta.url));
const noServersJson = fileURLToPath(new URL('./fixtures/no-servers-json/', import.meta.url));
const port = 4599;

describe('列挙と数え方', () => {
  it('.curl と .cmd を、種類を付けてファイル名の順に返す', () => {
    expect(listSnippets(fixtures).map((s) => `${s.kind}:${s.name}`)).toEqual(['request:ch00-get', 'command:ch00-list']);
  });

  it('find で数えた数が、列挙の数と一致する', () => {
    expect(countWithFind(fixtures)).toBe(listSnippets(fixtures).length);
    expect(countWithFind(fixtures)).toBe(2);
  });

  it('servers.json の無いディレクトリは、読むと例外になる', () => {
    expect(() => readServersFile(noServersJson)).toThrow();
  });

  it('既定のテストは uv の例を除いて回し、uv の例のテストは uv の例だけを回す', () => {
    const { regular, uv } = partitionSnippets(listSnippets(fixtures), ['ch00-list']);
    expect(regular.map((s) => s.name)).toEqual(['ch00-get']);
    expect(uv.map((s) => s.name)).toEqual(['ch00-list']);
    expect(partitionSnippets(listSnippets(fixtures), []).uv).toEqual([]);
  });

  it('servers.json に uv が無ければ、uv の名前は空として読む', () => {
    expect(readServersFile(fixtures).uv).toEqual([]);
  });
});

describe('servers.json の uv の検査', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'uv-snippets-'));
    writeFileSync(join(dir, 'ch00-spec.cmd'), 'npm run test:spec\n');
    writeFileSync(join(dir, 'ch00-plain.cmd'), 'echo uv\n');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('.cmd の無い uv の名前・commands にもある uv の名前・2 度書いた uv の名前を返す', () => {
    const file = readServersFile(fixtures);
    expect(uvNamesWithoutCmd(fixtures, { ...file, uv: ['ch00-list'] })).toEqual([]);
    expect(uvNamesWithoutCmd(fixtures, { ...file, uv: ['ch00-list', 'ch00-ghost'] })).toEqual(['ch00-ghost']);
    expect(uvNamesInCommands({ ...file, uv: ['ch00-get'] })).toEqual([]);
    expect(uvNamesInCommands({ ...file, uv: ['ch00-list'] })).toEqual(['ch00-list']);
    expect(repeatedUvNames({ ...file, uv: ['ch00-a', 'ch00-b'] })).toEqual([]);
    expect(repeatedUvNames({ ...file, uv: ['ch00-a', 'ch00-b', 'ch00-a', 'ch00-a'] })).toEqual(['ch00-a']);
  });

  it('npm run test:spec を呼ぶ行か、uv で始まる行がある .cmd を、uv を使うコマンドとして見分ける', () => {
    expect(commandUsesUv('npm run test:spec\n')).toBe(true);
    expect(commandUsesUv('cd tools\n  uv run st --version\n')).toBe(true);
    expect(commandUsesUv('npm run test:spec:other\n')).toBe(false);
    expect(commandUsesUv('echo uv\nnpm run test\n')).toBe(false);
  });

  it('uv を使う .cmd が servers.json の uv に無ければ、その名前を返す', () => {
    const file = { servers: {}, commands: {}, uv: [] };
    expect(uvCommandsOutsideList(dir, file)).toEqual(['ch00-spec']);
    expect(uvCommandsOutsideList(dir, { ...file, uv: ['ch00-spec'] })).toEqual([]);
  });
});

describe('servers.json の検査', () => {
  it('試しのファイルには食い違いが無い', () => {
    expect(findServersFileProblems(fixtures, readServersFile(fixtures))).toEqual([]);
  });

  it('.server の無い名前・.cmd の無い command・重なるポートを返す', () => {
    const file = readServersFile(fixtures);
    file.servers['ch00-ghost'] = { port, ready: { http: '/' } };
    file.commands['ch00-missing'] = [];
    expect(findServersFileProblems(fixtures, file)).toEqual([
      'servers.json の ch00-ghost に ch00-ghost.server が無い',
      'servers.json の commands の ch00-missing に ch00-missing.cmd が無い',
      `servers.json のポートが重なる: ${port}`,
    ]);
  });
});

describe('値を作るサーバーの印 (servers.json の spec)', () => {
  const scripts = {
    mock: 'npm run bundle && prism mock dist/openapi.yaml --port 3904',
    'mock:dynamic': 'npm run bundle && prism mock dist/openapi.yaml --port 3905 --dynamic',
  };
  const file = (specOfStatic?: string, specOfDynamic?: string) => ({
    servers: {
      'ch00-mock': { port: 4590, ready: { http: '/' }, spec: specOfStatic },
      'ch00-mock-dynamic': { port: 4591, ready: { http: '/' }, spec: specOfDynamic },
    },
    commands: {},
    uv: [],
  });
  const commandOf = (name: string) => (name === 'ch00-mock' ? 'npm run mock\n' : 'npm run mock:dynamic\n');

  it('--dynamic で起動するサーバーにだけ spec があれば、食い違いは無い', () => {
    expect(valueServerProblems(file(undefined, 'openapi/openapi.yaml'), commandOf, scripts)).toEqual([]);
  });

  it('値を作るサーバーの spec の書き忘れと、例を返すサーバーの spec を返す', () => {
    expect(valueServerProblems(file('openapi/openapi.yaml', undefined), commandOf, scripts)).toEqual([
      'ch00-mock は値を作るモックでないのに、servers.json に spec がある',
      'ch00-mock-dynamic は値を作るモックなのに、servers.json に spec が無い',
    ]);
  });
});

describe('出力のそろえ方', () => {
  it('CRLF を LF にし、Date ヘッダの値を固定の値にする', () => {
    const actual = 'HTTP/1.1 200 OK\r\nDate: Mon, 02 Nov 2026 12:34:56 GMT\r\nX-Date: Mon, 02 Nov 2026 12:34:56 GMT\r\n';
    expect(normalizeOutput(actual)).toBe(
      'HTTP/1.1 200 OK\nDate: Sat, 31 Oct 2026 09:00:00 GMT\nX-Date: Mon, 02 Nov 2026 12:34:56 GMT\n',
    );
  });

  it('形の違う Date の行は置き換えない', () => {
    expect(normalizeOutput('Date: yesterday\n')).toBe('Date: yesterday\n');
  });

  it('アプリが作った注文 ID と注文日時を、Location の行と本文の行の頭でだけ例の値にし、形が違えば置き換えない', () => {
    const made = '0199b1c2-3d4e-7f60-8a1b-2c3d4e5f6a7b';
    const body = (orderId: string, placedAt: string) => `{"orderId":"${orderId}","status":"PENDING","placedAt":"${placedAt}","total":3810}`;
    const actual = [
      `location: /orders/${made}`,
      body(made, '2026-12-03T04:05:06.789Z'),
      // 置き換えない形: 大文字・version 4・行の頭でない・注文日時の秒の小数が無い
      `location: /orders/${made.toUpperCase()}`,
      'location: /orders/0199b1c2-3d4e-4f60-8a1b-2c3d4e5f6a7b',
      ` ${body(made, '2026-12-03T04:05:06.789Z')}`,
      body(made, '2026-12-03T04:05:06Z'),
    ].join('\n');
    expect(normalizeOutput(actual)).toBe(
      [
        'location: /orders/01a194b4-978e-7c3a-9f21-6d4b8e2a1c05',
        body('01a194b4-978e-7c3a-9f21-6d4b8e2a1c05', '2026-11-01T01:23:45.678Z'),
        `location: /orders/${made.toUpperCase()}`,
        'location: /orders/0199b1c2-3d4e-4f60-8a1b-2c3d4e5f6a7b',
        ` ${body(made, '2026-12-03T04:05:06.789Z')}`,
        body(made, '2026-12-03T04:05:06Z'),
      ].join('\n'),
    );
  });

  it('Redocly CLI の lint と bundle の所要時間を、数でも <test> でも固定の値にし、行の形が違えば置き換えない', () => {
    const actual = [
      'openapi/openapi.yaml: validated in 48ms',
      'openapi/openapi.yaml: validated in <test>ms',
      '📦 Created a bundle for openapi/openapi.yaml at dist/openapi.yaml 7ms.',
      '📦 Created a bundle for openapi/openapi.yaml at dist/openapi.yaml <test>ms.',
      'validated in 48ms',
      '📦 Created a bundle for openapi/openapi.yaml 7ms.',
    ].join('\n');
    expect(normalizeOutput(actual)).toBe(
      [
        'openapi/openapi.yaml: validated in 35ms',
        'openapi/openapi.yaml: validated in 35ms',
        '📦 Created a bundle for openapi/openapi.yaml at dist/openapi.yaml 12ms.',
        '📦 Created a bundle for openapi/openapi.yaml at dist/openapi.yaml 12ms.',
        'validated in 48ms',
        '📦 Created a bundle for openapi/openapi.yaml 7ms.',
      ].join('\n'),
    );
  });

  it('Bruno CLI のリクエストごとの所要時間と、表の Duration の値を固定の値にし、行の形が違えば置き換えない', () => {
    const actual = [
      'place-order/accepted (201 Created) - 12 ms',
      'get-order/accepted-order (200 OK) - 1 ms',
      '│ Duration (ms) │     163      │',
      '│ Duration (ms) │     1042     │',
      'place-order/accepted (201 Created) - 12 seconds',
      '│ Requests      │ 6 (6 Passed) │',
    ].join('\n');
    expect(normalizeOutput(actual)).toBe(
      [
        'place-order/accepted (201 Created) - 3 ms',
        'get-order/accepted-order (200 OK) - 3 ms',
        '│ Duration (ms) │      80      │',
        '│ Duration (ms) │      80      │',
        'place-order/accepted (201 Created) - 12 seconds',
        '│ Requests      │ 6 (6 Passed) │',
      ].join('\n'),
    );
  });

  it('Schemathesis の所要時間・最後の区切りの行・設定のファイルの行・失敗の ID と本文の行を固定の値にし、形が違えば置き換えない', () => {
    const made = '01a24b71-5249-7580-8873-7389fc765eb6';
    const failedBody = (orderId: string, placedAt: string) =>
      `    \`{"orderId":"${orderId}","status":"PENDING","placedAt":"${placedAt}","contactEmail":"taro.test@example.com"}\``;
    const actual = [
      ' ✅  Loaded specification from dist/openapi.yaml (in 1.45s)',
      ' ✅  Examples (in 0.06s)',
      ' ❌  Coverage (in 0.58s)',
      '     Configuration:    /private/var/folders/zk/hhvx8rz52p96t1nf6skx7z040000',
      '                       gp/T/s11w/c/schemathesis.toml',
      '',
      '============================== 1 warning in 2.09s ==============================',
      '============================== 1 failure in 12.34s =============================',
      '1. Test Case ID: Z6gslT',
      failedBody(made, '2026-12-06T13:00:47.561Z'),
      // 置き換えない形: 所要時間の形が違う・schemathesis.toml でない設定のファイル・時間の無い区切り・番号の無い ID・字下げの無い本文
      ' ✅  Examples (in 1m 2s)',
      '     Configuration:    /tmp/other.toml',
      '=================================== SUMMARY ====================================',
      'Test Case ID: Z6gslT',
      failedBody(made, '2026-12-06T13:00:47.561Z').trimStart(),
    ].join('\n');
    expect(normalizeOutput(actual)).toBe(
      [
        ' ✅  Loaded specification from dist/openapi.yaml (in 1.20s)',
        ' ✅  Examples (in 0.50s)',
        ' ❌  Coverage (in 0.50s)',
        '     Configuration:    /path/to/rest-api-order/schemathesis.toml',
        '',
        '============================== 1 warning in 2.00s ==============================',
        '============================== 1 failure in 2.00s ==============================',
        '1. Test Case ID: abc123',
        failedBody('01a194b4-978e-7c3a-9f21-6d4b8e2a1c05', '2026-11-01T01:23:45.678Z'),
        ' ✅  Examples (in 1m 2s)',
        '     Configuration:    /tmp/other.toml',
        '=================================== SUMMARY ====================================',
        'Test Case ID: Z6gslT',
        failedBody(made, '2026-12-06T13:00:47.561Z').trimStart(),
      ].join('\n'),
    );
  });

  it('最後の空でない行をステータスコードとして読む', () => {
    expect(lastLine('{"orderId":"1"}\n201\n')).toBe('201');
    expect(lastLine('{"orderId":"1"}\n201\n')).not.toBe('200');
  });

  it('curl が接続するポートを読む', () => {
    expect(portsOfCurl("curl -s -w '\\n%{http_code}\\n' http://localhost:4010/orders")).toEqual([4010]);
  });

  it('ポートを省いた URL はスキームの既定のポートで読み、Referer やプロキシの値の URL は送り先に数えない', () => {
    expect(portsOfCurl('curl -s http://localhost/orders')).toEqual([80]);
    expect(portsOfCurl('curl -s https://127.0.0.1/orders')).toEqual([443]);
    expect(portsOfCurl('curl -s -e http://localhost:3999/ -x http://127.0.0.1:3128 http://localhost:3904/orders')).toEqual([3904]);
  });

  it('ヘッダの値の中の URL のポートは、接続するポートに数えない', () => {
    const preflight = "curl -s -i -X OPTIONS http://127.0.0.1:3904/orders \\\n  -H 'Origin: http://localhost:3903'";
    expect(portsOfCurl(preflight)).toEqual([3904]);
  });
});

describe('コマンドの実行', () => {
  it('標準出力と標準エラー出力を出た順にまとめ、終了コードを返す', () => {
    const command = readFileSync(`${fixtures}ch00-list.cmd`, 'utf8');
    expect(runCommand(command, root)).toEqual({ output: 'out\nerr\n', status: 3 });
  });

  it('末尾に改行が無いコマンドも同じ結果になる', () => {
    expect(runCommand('echo out\necho err >&2\nexit 3', root)).toEqual({ output: 'out\nerr\n', status: 3 });
  });

  it('FORCE_COLOR を引き継がず、NO_COLOR を渡す (Bruno CLI は FORCE_COLOR を NO_COLOR より優先する)', () => {
    vi.stubEnv('FORCE_COLOR', '1');
    try {
      expect(runCommand('echo "[$FORCE_COLOR][$NO_COLOR]"', root)).toEqual({ output: '[][1]\n', status: 0 });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('GitHub Actions の環境変数があっても、Redocly CLI の出力に色の符号が付かない', () => {
    vi.stubEnv('CI', 'true');
    vi.stubEnv('GITHUB_ACTIONS', 'true');
    // 手元に NO_COLOR があると、runCommand が NO_COLOR を渡さなくても色が付かず、確かめにならないので外す。
    vi.stubEnv('NO_COLOR', undefined);
    try {
      const { output, status } = runCommand(`npx redocly lint ${fixtureDir}/${baseFixture}`, root);
      expect(status).toBe(0);
      expect(output).toContain(`validating ${fixtureDir}/${baseFixture}...`);
      expect(output.includes('\u001b[')).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('プロセスグループのメンバー', () => {
  it('ps を起こせないときは、その理由を例外の文に入れる', () => {
    // ps の無い PATH で呼ぶ。理由を捨てると、何が起きたか分からない「ps が失敗した: 」だけが残る。
    vi.stubEnv('PATH', '/nonexistent');
    try {
      expect(() => liveGroupMembers(process.pid)).toThrow(/ENOENT/);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('サーバーとポート', () => {
  it('使われているポートでは assertPortFree が例外になり、空けば通る', async () => {
    const blocker = createServer();
    await new Promise<void>((resolve) => blocker.listen(port, resolve));
    await expect(assertPortFree(port)).rejects.toThrow(`ポート ${port} が使われている`);
    await new Promise<void>((resolve) => blocker.close(() => resolve()));
    await expect(assertPortFree(port)).resolves.toBeUndefined();
  });

  it('127.0.0.1 だけで待ち受けるサーバーがあっても、ポートが使われているとみなす', async () => {
    const blocker = createServer();
    await new Promise<void>((resolve) => blocker.listen(port, '127.0.0.1', resolve));
    try {
      await expect(assertPortFree(port)).rejects.toThrow(`ポート ${port} が使われている`);
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
    await expect(assertPortFree(port)).resolves.toBeUndefined();
  });

  it('::1 だけで待ち受けるサーバーがあっても、ポートが使われているとみなす (::1 の無い機では飛ばす)', async (context) => {
    const blocker = createServer();
    const error = await new Promise<NodeJS.ErrnoException | undefined>((resolve) => {
      blocker.once('error', resolve);
      blocker.listen(port, '::1', () => resolve(undefined));
    });
    if (error?.code === 'EADDRNOTAVAIL') return context.skip();
    if (error !== undefined) throw error;
    try {
      await expect(assertPortFree(port)).rejects.toThrow(`ポート ${port} が使われている`);
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
    await expect(assertPortFree(port)).resolves.toBeUndefined();
  });

  it('ポートが使われていれば、サーバーを起動しない', async () => {
    const blocker = createServer();
    await new Promise<void>((resolve) => blocker.listen(port, resolve));
    try {
      await expect(startServer('ch00-web', { port, ready: { http: '/' } }, `node test/fixtures/server.ts ${port}`, root)).rejects.toThrow(
        `ポート ${port} が使われている`,
      );
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });

  it('孫のプロセスで動くサーバーを起動して呼べ、止めるとポートが空く', async () => {
    // bash の下の sh の下で node が動く。プロセスグループで止めないと node が残る。
    const server = await startServer('ch00-web', { port, ready: { http: '/' } }, `sh -c 'node test/fixtures/server.ts ${port}'`, root);
    try {
      const result = runCurl(readFileSync(`${fixtures}ch00-get.curl`, 'utf8'), root);
      expect(normalizeOutput(result.stdout)).toBe(readFileSync(`${fixtures}ch00-get.out`, 'utf8'));
      expect(lastLine(result.stdout)).toBe('200');
    } finally {
      await stopServer(server);
    }
    await expect(assertPortFree(port)).resolves.toBeUndefined();
  });

  it('テストの curl は、curl の版に関わらず決まった User-Agent を送る', async () => {
    const server = await startServer('ch00-web', { port, ready: { http: '/' } }, `node test/fixtures/server.ts ${port}`, root);
    try {
      /*
       * 素の curl の値と区別できる値で、設定ファイルの仕組みそのものを確かめる (curl が 8.18.0 の機では、
       * 既定の値で確かめても、仕組みが効いていなくても通ってしまう)。
       */
      expect(runCurl(`curl -s http://localhost:${port}/ua`, root, 'snippet-test/1.0').stdout).toBe('snippet-test/1.0\n');
      expect(runCurl(`curl -s http://localhost:${port}/ua`, root).stdout).toBe(`${curlUserAgent}\n`);
    } finally {
      await stopServer(server);
    }
  });

  it('起動したサーバーのプロセスグループには生きたメンバーがあり、止めると無くなる', async () => {
    const server = await startServer('ch00-web', { port, ready: { http: '/' } }, `sh -c 'node test/fixtures/server.ts ${port}'`, root);
    const pgid = server.child.pid;
    if (pgid === undefined) throw new Error('起動したサーバーに PID が無い');
    try {
      expect(liveGroupMembers(pgid).length).toBeGreaterThan(0);
    } finally {
      await stopServer(server);
    }
    for (let i = 0; i < 50 && liveGroupMembers(pgid).length > 0; i++) await sleep(100);
    expect(liveGroupMembers(pgid)).toEqual([]);
  });

  it('先頭のプロセスが終わってまだ回収されていないグループには、生きたメンバーを数えず、信号も例外にしない', () => {
    // 先頭のプロセスに SIGTERM を送ってから、イベントループに戻らずに待つと、先頭は Z のまま残る (Node が回収しないため)。
    const pgid = spawnGroup('exec sleep 30');
    process.kill(-pgid, 'SIGTERM');
    expect(waitSync(() => groupMembers(pgid).length > 0 && groupMembers(pgid).every((m) => m.stat.startsWith('Z'))), '先頭が Z になる').toBe(true);
    expect(liveGroupMembers(pgid)).toEqual([]);
    if (process.platform === 'darwin') {
      // macOS の kill(2) は、この状態のグループに EPERM を返す。signalGroup はそれを止めた扱いにする。
      expect(() => process.kill(-pgid, 'SIGKILL')).toThrow(expect.objectContaining({ code: 'EPERM' }));
    }
    expect(() => signalGroup(pgid, 'SIGKILL')).not.toThrow();
  });

  it('生きたメンバーを数えるときに、終わって回収されていない (Z の) メンバーを除く', () => {
    // 背景の sleep は、exec で置き換わった sleep 30 の子になり、sleep は子を回収しないので、終わった後は Z のまま残る。
    // 背景の sleep を少し長くするのは、bash が exec より前にそれを回収しないため。
    const pgid = spawnGroup('sleep 0.3 & exec sleep 30');
    try {
      expect(waitSync(() => groupMembers(pgid).some((m) => m.pid !== pgid && m.stat.startsWith('Z'))), 'Z のメンバーができる').toBe(true);
      expect(liveGroupMembers(pgid)).toEqual([pgid]);
    } finally {
      process.kill(-pgid, 'SIGKILL');
    }
  });

  it('起動した子が終わっていれば、assertAlive が例外になる', async () => {
    const server = await startServer('ch00-web', { port, ready: { http: '/' } }, `node test/fixtures/server.ts ${port}`, root);
    try {
      assertAlive(server);
      if (server.child.pid !== undefined) process.kill(-server.child.pid, 'SIGTERM');
      for (let i = 0; i < 50 && !server.exited; i++) await sleep(100);
      expect(() => assertAlive(server)).toThrow('サーバー ch00-web が終わっている');
    } finally {
      await stopServer(server);
    }
  });

  it('起動の条件が成り立った直後に起動のコマンドが終わっていれば、孫のプロセスまで止めてから例外にする', async () => {
    /*
     * bash は ready を出してすぐ終わり、後ろで起こした node だけが残る。node が待ち受けるのは例外より後のことがあるので、
     * 例外の直後に空きを見ると、止めていない node を見逃す。例外の後は 2 秒待ってから、1 度だけ空きを見る
     * (待ち受けた node は自分からは止まらない)。待つ間に確かめないのは、確かめの待ち受けと重なると node が
     * EADDRINUSE で終わり、止めていなくても空くため。例外から 2 秒より後に待ち受けるほど遅い機では、止めていなくても通る。
     * 例外の文まで見るのは、起動を待つ間に終わったときの例外 (その分岐もグループを止める) で通らないようにするため。
     */
    await expect(
      startServer('ch00-web', { port, ready: { output: 'ready' } }, `node test/fixtures/server.ts ${port} & echo ready`, root),
    ).rejects.toThrow('サーバー ch00-web が起動の直後に終わった');
    await sleep(2_000);
    await expect(assertPortFree(port)).resolves.toBeUndefined();
  }, 10_000);

  it('起動を待つ間に止める合図を受けると例外になり、その後にプロセスグループが残らない', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'abort-start-'));
    const pidFile = join(dir, 'pid');
    const controller = new AbortController();
    try {
      /*
       * 待ち受けないコマンドなので、起動の条件は成り立たず、合図を受けるまで待ち続ける。
       * 止めてポートが空いてから例外にする順は、この it では見ない。コマンドはポートを取らず、
       * プロセスグループは例外の後に待ってから見るので、例外の後に止める実装でも通る。
       */
      const starting = startServer('ch00-web', { port, ready: { http: '/' } }, `echo $$ > ${pidFile}; exec sleep 30`, root, 30_000, controller.signal);
      for (let i = 0; i < 50 && !existsSync(pidFile); i++) await sleep(100);
      const pgid = Number(readFileSync(pidFile, 'utf8'));
      expect(liveGroupMembers(pgid).length).toBeGreaterThan(0);
      controller.abort();
      await expect(starting).rejects.toThrow('サーバー ch00-web の起動を、待つ途中で止めた');
      for (let i = 0; i < 50 && liveGroupMembers(pgid).length > 0; i++) await sleep(100);
      expect(liveGroupMembers(pgid)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15_000);

  it('止める合図を受けた後に呼ぶと、AbortError の例外になり、ポートは空いている', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      startServer('ch00-web', { port, ready: { http: '/' } }, `node test/fixtures/server.ts ${port}`, root, 30_000, controller.signal),
    ).rejects.toThrow('This operation was aborted');
    await expect(assertPortFree(port)).resolves.toBeUndefined();
  });
});

describe('例を回す処理が、比べる前に結果を it の meta に置く', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'run-example-'));
    writeFileSync(join(dir, 'servers.json'), JSON.stringify({ servers: {}, commands: {} }));
    writeFileSync(join(dir, 'ch00-pass.cmd'), 'echo hi\n');
    writeFileSync(join(dir, 'ch00-pass.out'), 'hi\n');
    writeFileSync(join(dir, 'ch00-exit.cmd'), 'echo bad\nexit 3\n');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const runOne = async (name: string, meta: TaskMeta) => {
    const snippet = listSnippets(dir).find((s) => s.name === name);
    if (snippet === undefined) throw new Error(`試しの例 ${name} が無い`);
    await new ExampleRunner(readServersFile(dir), dir, root).run(snippet, meta);
  };

  it('通る例は、終了コードと置き換えた後の出力を置き、最後の確かめ (alive) まで進む', async () => {
    const meta: TaskMeta = {};
    await runOne('ch00-pass', meta);
    expect(meta).toEqual({ exitCode: 0, output: 'hi\n', stage: 'alive' });
  });

  it('終了コードで落ちる例は、終了コードの確かめ (exit) で止まり、実際の終了コードと出力を置く', async () => {
    const meta: TaskMeta = {};
    await expect(runOne('ch00-exit', meta)).rejects.toThrow('ch00-exit の終了コード');
    expect(meta).toEqual({ exitCode: 3, output: 'bad\n', stage: 'exit' });
  });
});

describe('起動したサーバーの持ち方 (ServerPool)', () => {
  // 起動と停止の関数を差し替えるので、本物のサーバーは起動しない。名前だけを持つ RunningServer で足りる。
  const fake = (name: string) => ({ name }) as RunningServer;

  it('同じ名前のサーバーを起動の途中にもう一度頼んでも、1 回しか起動しない', async () => {
    let calls = 0;
    let finish: (server: RunningServer) => void = () => {};
    const pool = new ServerPool(
      () => {
        calls++;
        return new Promise<RunningServer>((resolve) => (finish = resolve));
      },
      async () => {},
    );
    const first = pool.get('a');
    const second = pool.get('a');
    finish(fake('a'));
    expect(await second).toBe(await first);
    expect(calls).toBe(1);
  });

  it('止めるのに 1 つ失敗しても、ほかを止めてから例外にし、持っているサーバーを空にする', async () => {
    const stopped: string[] = [];
    const pool = new ServerPool(
      async (name) => fake(name),
      async (server) => {
        if (server.name === 'a') throw new Error('a を止められない');
        // 止め終わるまで時間のかかるサーバー。失敗を見てすぐに例外にすると、止め終わる前に戻る。
        await sleep(50);
        stopped.push(server.name);
      },
    );
    for (const name of ['a', 'b', 'c']) await pool.get(name);
    await expect(pool.stopAll()).rejects.toThrow('a を止められない');
    expect(stopped.sort()).toEqual(['b', 'c']);
    expect(['a', 'b', 'c'].filter((name) => pool.has(name))).toEqual([]);
  });

  it('起動に失敗したサーバーは止めにかからず、stopAll は例外にしない', async () => {
    const stopped: string[] = [];
    const pool = new ServerPool(
      async () => {
        throw new Error('起動に失敗');
      },
      async (server) => {
        stopped.push(server.name);
      },
    );
    await expect(pool.get('a')).rejects.toThrow('起動に失敗');
    await expect(pool.stopAll()).resolves.toBeUndefined();
    expect(stopped).toEqual([]);
  });
});

describe('値を作るサーバーの応答を、仕様のスキーマで確かめる', () => {
  // 試しのサーバー (test/fixtures/schema/server.ts) は、パスごとに決まった応答を返す。仕様は test/fixtures/schema/openapi.yaml。
  let server: RunningServer;
  let check: (command: string, stdout: string) => string[];
  beforeAll(async () => {
    check = responseChecker(loadSpec('test/fixtures/schema/openapi.yaml'));
    server = await startServer('ch00-schema', { port, ready: { http: '/other' } }, `node test/fixtures/schema/server.ts ${port}`, root);
  }, 60_000);
  afterAll(() => stopServer(server));

  /** 記事の値を作る形の curl と同じ形 (-i と、最後の行にステータスコード) で呼び、本物の curl の出力を確かめる。 */
  function call(options: string): string[] {
    const command = `curl -s -i -w '\\n%{http_code}\\n' ${options}`;
    return check(command, runCurl(command, root).stdout);
  }

  it('仕様のスキーマに合う応答は、食い違いが無い (Content-Type の引数と、部品の応答の参照も読む)', () => {
    expect(call(`http://localhost:${port}/items/good`)).toEqual([]);
    expect(call(`http://localhost:${port}/items/missing`)).toEqual([]);
  });

  it('スキーマに合わない本文を返す', () => {
    expect(call(`http://localhost:${port}/items/bad`)).toEqual(['GET /items/bad の 200: /id must be string']);
  });

  it('仕様に無いパスを返す', () => {
    expect(call(`http://localhost:${port}/other`)).toEqual(['GET /other: 仕様にこのパスが無い']);
  });

  it('パスはあるが、仕様にそのメソッドが無いことを返す', () => {
    expect(call(`-X DELETE http://localhost:${port}/items/good`)).toEqual([
      'DELETE /items/good: 仕様の /items/{itemId} にメソッド DELETE が無い',
    ]);
  });

  it('仕様にそのステータスコードが無いことを返す', () => {
    expect(call(`http://localhost:${port}/items/teapot`)).toEqual([
      'GET /items/teapot: 仕様の /items/{itemId} の GET にステータスコード 418 が無い',
    ]);
  });

  it('仕様に本文のスキーマが無いこと (Content-Type が無い・スキーマが無い・スキーマが空) を返す', () => {
    expect(call(`http://localhost:${port}/items/xml`)).toEqual(['GET /items/xml の 200: 仕様に application/xml の本文が無い']);
    expect(call(`http://localhost:${port}/items/plain`)).toEqual(['GET /items/plain の 200 の text/plain: 仕様に本文のスキーマが無い']);
    expect(call(`http://localhost:${port}/items/csv`)).toEqual(['GET /items/csv の 200 の text/csv: 仕様に本文のスキーマが無い']);
  });

  it('静的なパスを、同じ形の変数のパスより先に当てる', () => {
    expect(call(`http://localhost:${port}/items/special`)).toEqual([]);
  });

  it('範囲のキー (4XX) を、その範囲のステータスコードに当て、default には当てない', () => {
    expect(call(`http://localhost:${port}/ranges/teapot`)).toEqual([]);
    expect(call(`http://localhost:${port}/defaults/teapot`)).toEqual([
      'GET /defaults/teapot: 仕様の /defaults/{defaultId} の GET にステータスコード 418 が無い',
    ]);
  });

  it('応答に Content-Type ヘッダが無いことを返す', () => {
    expect(call(`http://localhost:${port}/items/notype`)).toEqual(['GET /items/notype の 200: 応答に Content-Type ヘッダが無い']);
  });

  it('curl のメソッドとパスを読む (-X・-d・--data-raw・--json・-I・--head・行の続き・ヘッダの中の URL)', () => {
    expect(parseCurlRequest("curl -s -i \\\n  -X PATCH 'http://localhost:3905/orders/1?x=1'")).toEqual({ method: 'PATCH', path: '/orders/1' });
    expect(parseCurlRequest(`curl -s -d '{"a":1}' http://localhost:3905/orders`)).toEqual({ method: 'POST', path: '/orders' });
    expect(parseCurlRequest(`curl -s --data-raw '{"a":1}' http://localhost:3905/orders`)).toEqual({ method: 'POST', path: '/orders' });
    expect(parseCurlRequest(`curl -s --json '{"a":1}' http://localhost:3905/orders`)).toEqual({ method: 'POST', path: '/orders' });
    expect(parseCurlRequest('curl -s -I http://localhost:3905/orders/1')).toEqual({ method: 'HEAD', path: '/orders/1' });
    expect(parseCurlRequest('curl -s --head http://localhost:3905/orders/1')).toEqual({ method: 'HEAD', path: '/orders/1' });
    expect(parseCurlRequest('curl -s http://localhost:3905/orders/1')).toEqual({ method: 'GET', path: '/orders/1' });
    expect(parseCurlRequest("curl -s -H 'Origin: http://localhost:3903' http://localhost:3905/orders/1")).toEqual({ method: 'GET', path: '/orders/1' });
  });

  it('-i の無い出力と、最後の行がステータスコードでない出力は、読まずに例外にする', () => {
    expect(() => parseCurlResponse('{"id":"good"}\n200\n')).toThrow('-i が要る');
    expect(() => parseCurlResponse('HTTP/1.1 200 OK\nContent-Type: application/json\n\n{"id":"good"}\n')).toThrow('-w');
  });
});
