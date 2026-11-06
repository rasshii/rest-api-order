/*
 * 試しの仕様 (spike/trial-2020.yaml) を glue に読ませ、合うリクエストと反するリクエストを inject で送る。
 * 検証の器ごとに比べる。器の名前と設定は glue.ts と同じで、validators.ts にある。
 * 使い方: node spike/glue-trial.ts <strict2020|glue-doc|fastify-default> [仕様のファイル (既定は spike/trial-2020.yaml)]
 */
import { readFileSync } from 'node:fs';
import Fastify from 'fastify';
import openapiGlue from 'fastify-openapi-glue';
import { toValidatorName, useValidator } from './validators.ts';

const [modeArg = '', specFile = 'spike/trial-2020.yaml'] = process.argv.slice(2);
const mode = toValidatorName(modeArg);
const cases = JSON.parse(readFileSync('spike/trial-cases.json', 'utf8')) as { keyword: string; path: string; fits: unknown; violates: unknown }[];

const app = Fastify();
useValidator(app, mode);
const operationResolver = () => async (_request: unknown, reply: { code: (n: number) => unknown }) => {
  reply.code(204);
};
try {
  await app.register(openapiGlue, { specification: specFile, operationResolver });
  await app.ready();
} catch (error) {
  console.log(`## ${mode}: 起動できなかった: ${(error as Error).message}`);
  process.exit(1);
}

const rows = [];
for (const c of cases) {
  const send = async (payload: unknown) =>
    (await app.inject({ method: 'POST', url: c.path, payload: JSON.stringify(payload), headers: { 'content-type': 'application/json' } })).statusCode;
  const fits = await send(c.fits);
  const violates = await send(c.violates);
  rows.push({ keyword: c.keyword, fits, violates, ok: fits >= 200 && fits < 300 && !(violates >= 200 && violates < 300) });
}
console.log(`## ${mode} (${specFile}): 合うリクエストと反するリクエストのステータスコード`);
console.table(rows);
// run-all.sh が期待と比べる行
for (const r of rows) console.log(`row ${r.keyword}: fits=${r.fits} violates=${r.violates}`);
await app.close();
process.exitCode = rows.every((r) => r.ok) ? 0 : 1;
