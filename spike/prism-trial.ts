/*
 * 試しの仕様 (spike/trial-2020.yaml) を Prism のモックで動かし、合うリクエストと反するリクエストを送る。
 * 反するリクエストが 2xx 以外で拒まれ、合うリクエストが 2xx で受けられるかを見る (plan の完了条件 4)。
 * 使い方: node spike/prism-trial.ts <prism の実行ファイル> <ポート> [仕様のファイル (既定は spike/trial-2020.yaml)] [組のファイル (既定は spike/trial-cases.json)]
 * Prism は、スキーマをコンパイルできないと誤りを出さずにリクエストを受けるので、2xx は「スキーマが当たった」証拠にならない。反するリクエストが拒まれることで見る。
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const [prismBin = '', port = '4011', specFile = 'spike/trial-2020.yaml', casesFile = 'spike/trial-cases.json'] = process.argv.slice(2);
const cases = JSON.parse(readFileSync(casesFile, 'utf8')) as { keyword: string; path: string; fits: unknown; violates: unknown }[];

const prism = spawn(prismBin, ['mock', specFile, '-p', port], { stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
prism.stdout.on('data', (d) => (log += d));
prism.stderr.on('data', (d) => (log += d));

const base = `http://127.0.0.1:${port}`;
let ready = false;
for (let i = 0; i < 100 && !ready; i++) {
  await sleep(200);
  ready = log.includes('Prism is listening');
}
if (!ready) {
  prism.kill();
  console.log(log);
  throw new Error('Prism が起動しなかった');
}

const rows = [];
for (const c of cases) {
  const send = async (payload: unknown) => {
    const res = await fetch(`${base}${c.path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    const text = await res.text();
    // 本文は先頭だけを出すので、行どうしで本文が同じかは sha256 の先頭 12 桁で見る
    return { status: res.status, detail: res.status >= 400 ? text.slice(0, 160) : '', bodySha: createHash('sha256').update(text).digest('hex').slice(0, 12) };
  };
  const fits = await send(c.fits);
  const violates = await send(c.violates);
  rows.push({ keyword: c.keyword, fits: fits.status, violates: violates.status, ok: fits.status >= 200 && fits.status < 300 && !(violates.status >= 200 && violates.status < 300), violatesDetail: violates.detail, violatesBodySha: violates.bodySha });
}
prism.kill();
console.log(`## Prism (${specFile}): 合うリクエストと反するリクエストのステータスコード`);
console.table(rows.map(({ violatesDetail, violatesBodySha, ...r }) => r));
for (const r of rows) console.log(`${r.keyword}: ${r.violatesDetail}`);
// run-all.sh が期待と比べる行
for (const r of rows) console.log(`row ${r.keyword}: fits=${r.fits} violates=${r.violates} violatesBody=${r.violatesBodySha}`);
process.exitCode = rows.every((r) => r.ok) ? 0 : 1;
