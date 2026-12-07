/*
 * 起動の入口 (app/server.ts) が、環境変数 ORDER_API_PORT が 1〜65535 の整数でなければ、誤りの文を出して終了コード 1 で終わることを確かめる。
 * server.ts は読み込むと待ち受けるので、import せずに子のプロセスで起こす。
 * 止まらないと、0 なら OS が選ぶポートで誤りを出さずに起動し、読者が指したのと別のポートでアプリが動く。
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));

it('ORDER_API_PORT が 1〜65535 の整数でなければ、誤りの文を出して終了コード 1 で終わる', () => {
  // 1e3 は、Number が 1000 と読む、整数の数字でない書き方。
  for (const value of ['0', '65536', '1e3', 'abc']) {
    // 止まらずに待ち受けると終わらないので、時間を切る (切ったときの status は null)。
    const result = spawnSync(process.execPath, ['app/server.ts'], {
      cwd: root,
      env: { ...process.env, ORDER_API_PORT: value },
      encoding: 'utf8',
      timeout: 10_000,
    });
    expect(result.status, value).toBe(1);
    expect(result.stderr, value).toContain(`ORDER_API_PORT は 1〜65535 の整数にする (今は ${JSON.stringify(value)})`);
  }
}, 60_000);
