/*
 * 記事に載せた curl とコマンドを、記事と同じ形で実行して比べるための処理。
 * 記事の例をどう確かめているかは、ガイドの第 1 章の「記事の例は動かして確かめている」節
 * (https://notes.rewheel.dev/docs/rest-api/introduction#記事の例は動かして確かめている) にある。
 */
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export interface ServerSpec {
  port: number;
  /** 起動を待つ条件。HTTP で応答が返るか、標準出力か標準エラー出力に文字列が出るか。 */
  ready: { http: string } | { output: string };
  /**
   * 値を作るサーバー (応答の値が毎回変わるモック) なら、応答を確かめる仕様の入口 (サンプルリポジトリの root からの相対パス)。
   * このサーバーへの例は、値を .out で比べず、ステータスコードを .status で、本文をこの仕様のスキーマで確かめる。
   */
  spec?: string;
}

export interface ServersFile {
  servers: Record<string, ServerSpec>;
  /** command の名前ごとに、その command が使うサーバーの名前。 */
  commands: Record<string, string[]>;
  /**
   * uv (Schemathesis) の要る command の名前。既定のテスト (npm run verify) はこの例を飛ばし、
   * uv の例のテスト (npm run test:snippets:uv) だけが回す。この例はサーバーを使わない (npm run test:spec が自分でアプリを起動する)。
   */
  uv: string[];
}

/** npm run test:spec (tools/test-spec.ts) がアプリを起動するポート。servers.json のどのサーバーのポートとも重ねない。 */
export const specAppPort = 3907;

export interface Snippet {
  name: string;
  kind: 'request' | 'command';
  file: string;
}

/** snippets のディレクトリの .curl と .cmd を、ファイル名の順 (名前が ch<章>-<順>-<内容> なので、章ごとに記事の順) に返す。 */
export function listSnippets(dir: string): Snippet[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.curl') || f.endsWith('.cmd'))
    .sort()
    .map((f) => ({
      name: f.replace(/\.(curl|cmd)$/, ''),
      kind: f.endsWith('.curl') ? 'request' : 'command',
      file: join(dir, f),
    }));
}

/**
 * listSnippets と別の方法 (find) で、.curl と .cmd のファイルの数を数える。
 * 列挙の誤りで 1 つも走らなかったときに、走った数との突き合わせで気づくため。
 */
export function countWithFind(dir: string): number {
  const result = spawnSync(
    'find',
    [dir, '-maxdepth', '1', '-type', 'f', '(', '-name', '*.curl', '-o', '-name', '*.cmd', ')'],
    { encoding: 'utf8' },
  );
  if (result.status !== 0) {
    throw new Error(`find が失敗した: ${result.stderr}`);
  }
  return result.stdout.split('\n').filter((line) => line !== '').length;
}

/** servers.json を読む。無ければ例外にする (別のディレクトリを読んで 0 件で通るのを防ぐため)。 */
export function readServersFile(dir: string): ServersFile {
  const raw = JSON.parse(readFileSync(join(dir, 'servers.json'), 'utf8')) as Partial<ServersFile>;
  return { servers: raw.servers ?? {}, commands: raw.commands ?? {}, uv: raw.uv ?? [] };
}

/**
 * 例を、既定のテストが回すもの (regular) と、uv の例のテストだけが回すもの (uv) に分ける。並びは listSnippets のまま。
 * 既定のテストは uv の例を飛ばした例として登録し、uv の例のテストは uv の例だけを登録する。
 */
export function partitionSnippets(snippets: Snippet[], uvNames: readonly string[]): { regular: Snippet[]; uv: Snippet[] } {
  const uv = new Set(uvNames);
  return { regular: snippets.filter((s) => !uv.has(s.name)), uv: snippets.filter((s) => uv.has(s.name)) };
}

/*
 * servers.json と snippets のファイルの食い違いを、確かめごとに分けて返す。既定のテストは確かめごとに it を分け、
 * どの確かめで落ちたかを it の名前で読めるようにする。
 */

/** .server のファイルがあるのに、servers.json の servers に無い名前。 */
export function serverFilesWithoutEntry(dir: string, file: ServersFile): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.server'))
    .map((f) => f.replace(/\.server$/, ''))
    .filter((name) => !(name in file.servers));
}

/** servers.json の servers にあるのに、.server のファイルが無い名前。 */
export function serverEntriesWithoutFile(dir: string, file: ServersFile): string[] {
  const names = readdirSync(dir);
  return Object.keys(file.servers).filter((name) => !names.includes(`${name}.server`));
}

/** servers.json の commands にあるのに、.cmd のファイルが無い名前。 */
export function commandsWithoutCmd(dir: string, file: ServersFile): string[] {
  const names = readdirSync(dir);
  return Object.keys(file.commands).filter((name) => !names.includes(`${name}.cmd`));
}

/** servers.json の servers で、2 つ以上のサーバーが使うポート。 */
export function repeatedPorts(file: ServersFile): number[] {
  const ports = Object.values(file.servers).map((s) => s.port);
  return [...new Set(ports.filter((p, i) => ports.indexOf(p) !== i))];
}

/** servers.json と snippets のファイルの食い違いを、上の確かめの順に文で返す。 */
export function findServersFileProblems(dir: string, file: ServersFile): string[] {
  const repeated = repeatedPorts(file);
  return [
    ...serverFilesWithoutEntry(dir, file).map((name) => `${name}.server が servers.json の servers に無い`),
    ...serverEntriesWithoutFile(dir, file).map((name) => `servers.json の ${name} に ${name}.server が無い`),
    ...commandsWithoutCmd(dir, file).map((name) => `servers.json の commands の ${name} に ${name}.cmd が無い`),
    ...(repeated.length > 0 ? [`servers.json のポートが重なる: ${repeated.join(', ')}`] : []),
  ];
}

/** servers.json の uv にあるのに、.cmd のファイルが無い名前。 */
export function uvNamesWithoutCmd(dir: string, file: ServersFile): string[] {
  const names = readdirSync(dir);
  return file.uv.filter((name) => !names.includes(`${name}.cmd`));
}

/** servers.json の uv と commands の両方にある名前 (uv の例はサーバーを使わないので、commands に書かない)。 */
export function uvNamesInCommands(file: ServersFile): string[] {
  return file.uv.filter((name) => name in file.commands);
}

/** servers.json の uv に 2 度以上書いた名前。 */
export function repeatedUvNames(file: ServersFile): string[] {
  return [...new Set(file.uv.filter((name, i) => file.uv.indexOf(name) !== i))];
}

/** コマンドが uv を使うか。npm run test:spec を呼ぶ行か、uv で始まる行があれば使う。 */
export function commandUsesUv(content: string): boolean {
  return content.split('\n').some((line) => /^\s*(?:npm run test:spec(?:\s|$)|uv\s)/.test(line));
}

/**
 * uv を使う .cmd なのに、servers.json の uv に無い名前。書き忘れると、既定のテストがその例を回し、
 * uv のある手元では st を回して黙って通り、uv の無い機 (CI の verify の job) では落ちる。
 */
export function uvCommandsOutsideList(dir: string, file: ServersFile): string[] {
  return listSnippets(dir)
    .filter((s) => s.kind === 'command' && !file.uv.includes(s.name) && commandUsesUv(readFileSync(s.file, 'utf8')))
    .map((s) => s.name);
}

/**
 * 値を作るサーバー (起動のコマンドが prism mock に --dynamic を付けるもの) と、servers.json の spec の食い違いを返す。
 * spec を書き忘れると、そのサーバーへの例はスキーマで確かめられないまま通り、
 * 例を返すサーバーに spec を書くと、値を作っていない応答を、値を作った応答として確かめたことになるため。
 * command は .server の中身。npm run <名前> なら、scripts のその名前の中身を見る。
 */
export function valueServerProblems(file: ServersFile, commandOf: (name: string) => string, scripts: Record<string, string>): string[] {
  const problems: string[] = [];
  for (const [name, spec] of Object.entries(file.servers)) {
    const command = commandOf(name).trim();
    const script = /^npm run ([\w:-]+)$/.exec(command)?.[1];
    const resolved = script === undefined ? command : (scripts[script] ?? '');
    const dynamic = /\bprism mock\b/.test(resolved) && /(^|\s)(--dynamic|-d)(\s|$)/.test(resolved);
    if (dynamic && spec.spec === undefined) problems.push(`${name} は値を作るモックなのに、servers.json に spec が無い`);
    if (!dynamic && spec.spec !== undefined) problems.push(`${name} は値を作るモックでないのに、servers.json に spec がある`);
  }
  return problems;
}

/**
 * curl のコマンドを語に分ける。照合する curl は、引用符と行の続きだけを使う (記事の決まり) ので、それだけを扱う。
 * 引用符の中の空白は語を分けないので、-H 'Origin: http://...' のヘッダの値は 1 つの語のまま残り、URL の語にならない。
 */
export function curlWords(command: string): string[] {
  const joined = command.replace(/\\\n/g, ' ');
  return [...joined.matchAll(/'([^']*)'|"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
}

/** 値に URL を取るが、その URL が送り先でない option (Referer・プロキシ)。 */
const urlValueOptions = ['-e', '--referer', '-x', '--proxy', '--preproxy'];

/**
 * curl のコマンドの、送り先の URL (http か https で始まる語) を返す。
 * ヘッダや本文の中の URL と、urlValueOptions の値の URL は含まない。
 */
export function curlUrls(command: string): URL[] {
  const words = curlWords(command);
  return words
    .filter((word, index) => /^https?:\/\//.test(word) && !urlValueOptions.includes(words[index - 1] ?? ''))
    .map((word) => new URL(word));
}

/** curl のコマンドが接続する localhost のポートを返す。ポートを省いた URL は、スキームの既定 (http は 80、https は 443)。 */
export function portsOfCurl(command: string): number[] {
  const ports = curlUrls(command)
    .filter((url) => url.hostname === 'localhost' || url.hostname === '127.0.0.1')
    .map((url) => Number(url.port || (url.protocol === 'https:' ? 443 : 80)));
  return [...new Set(ports)];
}

/** 出力の最後の空でない行。結果を記事で比べない curl の、-w の %{http_code} を読む。 */
export function lastLine(text: string): string {
  const lines = text.split('\n').filter((line) => line.trim() !== '');
  return lines.at(-1) ?? '';
}

/**
 * ポートが使われているかを、127.0.0.1・::1・host を省いた形 (全部のアドレス) の順に待ち受けて確かめる。
 * macOS では、127.0.0.1 だけで待ち受けるサーバー (Prism の既定) があっても、host を省いた待ち受けは成功するので、
 * host を省いた形だけでは、そのサーバーに気づかない。::1 を持たない機 (EADDRNOTAVAIL) と、IPv6 を使えない機 (EAFNOSUPPORT) では、
 * そのアドレスは空いているとみなす。
 */
const probeHosts: (string | undefined)[] = ['127.0.0.1', '::1', undefined];
const absentAddressCodes = ['EADDRNOTAVAIL', 'EAFNOSUPPORT'];

function probePort(port: number, host: string | undefined): Promise<string | undefined> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', (error: NodeJS.ErrnoException) => resolve(absentAddressCodes.includes(error.code ?? '') ? undefined : (error.code ?? 'error')));
    const listening = () => probe.close(() => resolve(undefined));
    if (host === undefined) probe.listen(port, listening);
    else probe.listen(port, host, listening);
  });
}

/** 指定のポートで待ち受けられることを確かめる。使われているか、ほかの理由 (EACCES など) で待ち受けられなければ例外にする。 */
export async function assertPortFree(port: number): Promise<void> {
  for (const host of probeHosts) {
    const code = await probePort(port, host);
    if (code === 'EADDRINUSE') {
      throw new Error(`ポート ${port} が使われている (${host ?? '全部のアドレス'} で ${code})。同じポートで動いている別のサーバーを止めてから回す`);
    }
    if (code !== undefined) throw new Error(`ポート ${port} で待ち受けられない (${host ?? '全部のアドレス'} で ${code})`);
  }
}

export interface RunningServer {
  name: string;
  spec: ServerSpec;
  child: ChildProcess;
  output: string;
  exited: boolean;
}

/**
 * .server のコマンドを、新しいプロセスグループで起動して、起動の条件を待つ。
 * プロセスグループにするのは、npm run が起こす孫のプロセスまで、止めるときにまとめて止めるため。
 * signal を渡すと、起動の条件を待つ間に止められる。止めたときは、プロセスグループを止めてポートが空くのを待ってから例外にする
 * (npm run test:spec が、起動を待つ間の Ctrl-C でアプリを残さないため)。
 */
export async function startServer(
  name: string,
  spec: ServerSpec,
  command: string,
  cwd: string,
  timeoutMs = 30_000,
  signal?: AbortSignal,
): Promise<RunningServer> {
  signal?.throwIfAborted();
  await assertPortFree(spec.port);
  const child = spawn('bash', ['-c', command], { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const server: RunningServer = { name, spec, child, output: '', exited: false };
  child.stdout?.on('data', (chunk) => (server.output += String(chunk)));
  child.stderr?.on('data', (chunk) => (server.output += String(chunk)));
  child.once('exit', () => (server.exited = true));

  const deadline = Date.now() + timeoutMs;
  while (!(await isReady(server))) {
    if (signal?.aborted) {
      await stopServer(server);
      throw new Error(`サーバー ${name} の起動を、待つ途中で止めた`);
    }
    if (server.exited) {
      // bash が終わっても、npm run が起こした孫のプロセスが残っていることがある。
      if (child.pid !== undefined) signalGroup(child.pid, 'SIGKILL');
      throw new Error(`サーバー ${name} が起動の途中で終わった:\n${server.output}`);
    }
    if (Date.now() > deadline) {
      await stopServer(server);
      throw new Error(`サーバー ${name} の起動を ${timeoutMs}ms 待ったが、条件が成り立たない:\n${server.output}`);
    }
    await sleep(100);
  }
  // 起動の条件が成り立ったのと同じ間に止められたときも、返さずに止める (返した server は、止めた呼び出し側がもう扱わない)。
  if (signal?.aborted) {
    await stopServer(server);
    throw new Error(`サーバー ${name} の起動を、待つ途中で止めた`);
  }
  /*
   * 起動の条件が成り立った直後に、起動のコマンドが終わっていることがある (空きを確かめてから待ち受けるまでの間に別の実行が
   * ポートを取ったときや、コマンドがサーバーを後ろで起こして先に終わったとき)。返さない server は呼び出し側が止めないので、
   * 孫のプロセスが残らないよう、ここでプロセスグループを止めてから例外にする。
   */
  if (server.exited) {
    if (child.pid !== undefined) signalGroup(child.pid, 'SIGKILL');
    throw new Error(`サーバー ${name} が起動の直後に終わった:\n${server.output}`);
  }
  return server;
}

/**
 * 起動したサーバーを名前で持ち、同じ名前のサーバーを 2 つ起動しないようにする。
 * 起動の途中の Promise を持つのは、例が時間切れで終わっても起動は続くので、次の例が同じサーバーをもう 1 つ起動しないようにするため。
 * 起動と停止の関数を受け取るのは、起動の重なりと停止の失敗を、本物のサーバーなしに harness.test.ts で確かめるため。
 */
export class ServerPool {
  readonly #starting = new Map<string, Promise<RunningServer>>();
  readonly #start: (name: string) => Promise<RunningServer>;
  readonly #stop: (server: RunningServer) => Promise<void>;

  constructor(start: (name: string) => Promise<RunningServer>, stop: (server: RunningServer) => Promise<void> = stopServer) {
    this.#start = start;
    this.#stop = stop;
  }

  has(name: string): boolean {
    return this.#starting.has(name);
  }

  /** name のサーバーを返す。まだ起動していなければ、起動を始める。 */
  get(name: string): Promise<RunningServer> {
    let starting = this.#starting.get(name);
    if (starting === undefined) {
      starting = this.#start(name);
      this.#starting.set(name, starting);
    }
    return starting;
  }

  /**
   * 持っているサーバーを、すべて同時に止めにかかる。1 つを止めるのに失敗しても、残りは止めてから失敗にする。
   * 起動に失敗したサーバーは、startServer がプロセスグループを止めていて、その失敗は起動を待った例が報告している。
   */
  async stopAll(): Promise<void> {
    const all = [...this.#starting.values()];
    this.#starting.clear();
    const results = await Promise.allSettled(
      all.map(async (starting) => {
        const server = await starting.catch(() => undefined);
        if (server !== undefined) await this.#stop(server);
      }),
    );
    const errors = results.flatMap((result) => (result.status === 'rejected' ? [String(result.reason)] : []));
    if (errors.length > 0) throw new Error(`サーバーを止められなかった:\n${errors.join('\n')}`);
  }
}

async function isReady(server: RunningServer): Promise<boolean> {
  const { ready, port } = server.spec;
  if ('output' in ready) return server.output.includes(ready.output);
  try {
    /*
     * IP アドレスでなく localhost に送る。macOS と Node.js 26 で測ると、127.0.0.1 に送ると ::1 だけで待ち受けるサーバーに
     * 届かず、localhost なら 127.0.0.1 だけで待ち受けるサーバーにも ::1 だけで待ち受けるサーバーにも届いた。
     * localhost がどのアドレスに解決されるかは、機の設定 (/etc/hosts など) で変わる。
     */
    await fetch(`http://localhost:${port}${ready.http}`);
    return true;
  } catch {
    // まだ待ち受けていない (接続を断られた)。
    return false;
  }
}

/**
 * 起動した子のプロセスが生きていることを確かめる。
 * 空きを確かめてから待ち受けるまでの間に別の実行がポートを取ると、こちらの子は終わり、
 * 起動の条件と curl は相手のサーバーで成り立ってしまうため、例の後に確かめる
 * (起動の直後は、startServer が同じ条件を見て、プロセスグループを止めてから例外にする)。
 */
export function assertAlive(server: RunningServer): void {
  if (server.exited) {
    throw new Error(`サーバー ${server.name} が終わっている:\n${server.output}`);
  }
}

/** プロセスグループごと止めて、ポートが空くのを待つ。 */
export async function stopServer(server: RunningServer, timeoutMs = 10_000): Promise<void> {
  const pid = server.child.pid;
  if (pid !== undefined) {
    signalGroup(pid, 'SIGTERM');
    const deadline = Date.now() + timeoutMs;
    while (!(await isPortFree(server.spec.port)) && Date.now() < deadline) {
      await sleep(100);
    }
    signalGroup(pid, 'SIGKILL');
  }
  await assertPortFree(server.spec.port);
}

/** プロセスグループに信号を送る。グループが無いか、終わったメンバーしか残っていなければ、何もしない。 */
export function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // グループのプロセスがすべて終わっていれば ESRCH になる。止める目的は果たしている。
    if (code === 'ESRCH') return;
    /*
     * macOS の kill(2) は、グループの先頭のプロセスが終わって、まだ親 (このテストのプロセス) に回収されていない
     * (ps の状態が Z の) ときにも EPERM を返す。生きているメンバーが残っていなければ、止める目的は果たしている。
     */
    if (code === 'EPERM' && liveGroupMembers(pid).length === 0) return;
    throw error;
  }
}

/** プロセスグループのメンバーの PID と ps の状態。ps を起こせないか ps が失敗したら、その理由を例外にする。 */
export function groupMembers(pgid: number): { pid: number; stat: string }[] {
  const result = spawnSync('ps', ['-A', '-o', 'pid=,pgid=,stat='], { encoding: 'utf8' });
  if (result.error) throw new Error(`ps を起こせない: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`ps が失敗した (終了コード ${result.status}): ${result.stderr}`);
  return result.stdout
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter(([, group, stat]) => Number(group) === pgid && stat !== undefined)
    .map(([pid, , stat]) => ({ pid: Number(pid), stat }));
}

/** プロセスグループのメンバーのうち、終わっていない (ps の状態が Z でない) ものの PID を返す。 */
export function liveGroupMembers(pgid: number): number[] {
  return groupMembers(pgid)
    .filter((member) => !member.stat.startsWith('Z'))
    .map((member) => member.pid);
}

async function isPortFree(port: number): Promise<boolean> {
  try {
    await assertPortFree(port);
    return true;
  } catch {
    return false;
  }
}

/** テストの curl が送る User-Agent。記事の結果もこの値で載せる。 */
export const curlUserAgent = 'curl/8.18.0';

/**
 * curl を本物の curl で実行する。比べるのは標準出力だけ。
 * User-Agent は curl の版で変わり、エコーサーバーの応答の本文と Content-Length も変わるので、
 * 設定ファイル ($CURL_HOME/.curlrc) で決まった値にする。実行する人の ~/.curlrc も読まなくなる。
 */
export function runCurl(
  command: string,
  cwd: string,
  userAgent: string = curlUserAgent,
): { stdout: string; status: number } {
  const curlHome = mkdtempSync(join(tmpdir(), 'snippet-curl-'));
  try {
    writeFileSync(join(curlHome, '.curlrc'), `user-agent = "${userAgent}"\n`);
    const result = spawnSync('bash', ['-c', command], {
      cwd,
      encoding: 'utf8',
      timeout: 60_000,
      env: { ...process.env, CURL_HOME: curlHome },
    });
    if (result.error) throw result.error;
    if (result.status === null) throw new Error(`curl がシグナル ${result.signal} で終わった`);
    return { stdout: result.stdout, status: result.status };
  } finally {
    rmSync(curlHome, { recursive: true, force: true });
  }
}

/**
 * コマンドを実行し、標準出力と標準エラー出力を、端末に出る順で 1 つにまとめて返す。
 * 2 つの出力に同じファイルの記述子を渡すと、書いた順に同じファイルへ並ぶ。
 * コマンドの後ろに 2>&1 を文字で足すと、末尾の改行の後の別のコマンドになり、まとまらない。
 * NO_COLOR を渡すのは、Redocly CLI などが端末でなくても CI と GITHUB_ACTIONS の環境変数があると色の符号を出し、
 * 記事に載せた出力と食い違うため。FORCE_COLOR を外すのは、Bruno CLI が FORCE_COLOR を NO_COLOR より優先して色の符号を出すため。
 */
export function runCommand(command: string, cwd: string): { output: string; status: number } {
  const dir = mkdtempSync(join(tmpdir(), 'snippet-'));
  const path = join(dir, 'output.txt');
  const fd = openSync(path, 'w');
  try {
    const { FORCE_COLOR: _forced, ...inherited } = process.env;
    const env = { ...inherited, NO_COLOR: '1' };
    const result = spawnSync('bash', ['-c', command], { cwd, env, stdio: ['ignore', fd, fd], timeout: 300_000 });
    if (result.error) throw result.error;
    if (result.status === null) throw new Error(`コマンドがシグナル ${result.signal} で終わった`);
    return { output: readFileSync(path, 'utf8'), status: result.status };
  } finally {
    closeSync(fd);
    rmSync(dir, { recursive: true, force: true });
  }
}
