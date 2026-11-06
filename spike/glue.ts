/*
 * 第 2 部の道具 (Fastify 5 + fastify-openapi-glue) に第 1 部の仕様を読ませ、全 operationId に仮のハンドラを置いて起動し、inject で 1 回ずつ呼ぶ。
 * 仕様は内部の $ref だけを持つ 1 ファイルで渡す (分割した後の tag では束ねた出力)。別のファイルへの $ref と Path Item の $ref は、
 * glue が解いた操作とこのスクリプトが数える操作が食い違うので、読む前に止める。
 * glue が操作を外す (x-no-fastify-config など) と起動は通るので、glue が解決を頼んだ operationId の集合を仕様の集合と比べる。
 * inject で呼ぶ操作の集合も仕様の集合と比べ、呼んでいない operationId を残したまま通らないようにする (メソッドと、url が仕様のパスに合うかも比べる)。
 * 使い方: node spike/glue.ts <仕様の YAML> [strict2020|glue-doc|fastify-default]
 * 検証の器の設定は validators.ts にある (既定は strict2020)。
 */
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import Fastify from 'fastify';
import openapiGlue from 'fastify-openapi-glue';
import { parse } from 'yaml';
import { toValidatorName, useValidator } from './validators.ts';

type Handler = (request: unknown, reply: { code: (n: number) => unknown; header: (k: string, v: string) => unknown }) => Promise<unknown>;

const [specPath = '', validatorArg = 'strict2020'] = process.argv.slice(2);
const validator = toValidatorName(validatorArg);
const spec = parse(readFileSync(specPath, 'utf8')) as { paths: Record<string, Record<string, { operationId?: string }>> };

const refs: { at: string; ref: string }[] = [];
const collectRefs = (node: unknown, at: string): void => {
  if (typeof node !== 'object' || node === null) return;
  for (const [key, value] of Object.entries(node)) {
    if (key === '$ref' && typeof value === 'string') refs.push({ at, ref: value });
    else collectRefs(value, `${at}/${key}`);
  }
};
collectRefs(spec, '#');
const externalRefs = refs.filter((r) => !r.ref.startsWith('#'));
const pathItemRefs = Object.entries(spec.paths).filter(([, item]) => '$ref' in item).map(([path]) => path);
if (externalRefs.length > 0 || pathItemRefs.length > 0) {
  console.log('## 読めない形の仕様: 束ねた出力を渡す', { externalRefs, pathItemRefs });
  process.exit(2);
}

const methods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
const specOperations = Object.entries(spec.paths).flatMap(([path, item]) =>
  Object.entries(item).filter(([m]) => methods.includes(m)).map(([m, op]) => ({ method: m.toUpperCase(), path, operationId: op.operationId ?? '' })),
);

const order = JSON.parse(readFileSync('examples/orders/order.json', 'utf8')) as { orderId: string };
const placeOrderRequest = JSON.parse(readFileSync('examples/orders/place-order-request.json', 'utf8')) as Record<string, unknown>;

// 仮のハンドラ: どちらも 09 章の例の注文を返す
const handlers: Record<string, Handler> = {
  placeOrder: async (_request, reply) => {
    reply.code(201);
    reply.header('Location', `/orders/${order.orderId}`);
    return order;
  },
  getOrder: async () => order,
};

// inject で呼ぶもの。キーは operationId で、仕様の operationId の集合と比べる
const calls: Record<string, { method: 'GET' | 'POST'; url: string; payload?: unknown; status: number; body: unknown }> = {
  placeOrder: { method: 'POST', url: '/orders', payload: placeOrderRequest, status: 201, body: order },
  getOrder: { method: 'GET', url: `/orders/${order.orderId}`, status: 200, body: order },
};

const resolved: string[] = [];
const operationResolver = (operationId: string, method: string, path: string): Handler => {
  resolved.push(`${method} ${path} ${operationId}`);
  const handler = handlers[operationId];
  if (handler === undefined) throw new Error(`仮のハンドラが無い operationId: ${operationId}`);
  return handler;
};

const app = Fastify();
useValidator(app, validator);
await app.register(openapiGlue, { specification: specPath, operationResolver });
await app.ready();

console.log(`## 起動した (検証の器: ${validator})`);
console.log(app.printRoutes({ commonPrefix: false }));

const specSet = specOperations.map((o) => `${o.method} ${o.path} ${o.operationId}`).sort();
const resolvedSet = [...resolved].sort();
const sameOps = isDeepStrictEqual(specSet, resolvedSet);
const specIds = specOperations.map((o) => o.operationId).sort();
const callIds = Object.keys(calls).sort();
/*
 * 仕様のパスのテンプレート ({orderId} などの変数を持つ) を、1 つの区切りに当たる正規表現にする。
 * url を取り違えた呼び出しは今の操作では 404 で落ちるが、同じメソッドの操作が並ぶと別のルートに当たって通りうるので、パスでも比べる。
 */
const pathPattern = (path: string): RegExp =>
  new RegExp(`^${path.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{[^}]+\}/g, '[^/]+')}$`);
const sameCalls = isDeepStrictEqual(specIds, callIds) && specOperations.every((o) => {
  const c = calls[o.operationId];
  return c?.method === o.method && pathPattern(o.path).test(c.url);
});
console.log('## 仕様の操作・glue が解決を頼んだ操作・inject で呼ぶ操作');
console.log({ spec: specSet, resolved: resolvedSet, calls: callIds, sameOps, sameCalls });

console.log('## inject で 1 回ずつ呼ぶ');
let failed = 0;
for (const [operationId, c] of Object.entries(calls)) {
  const res = await app.inject({ method: c.method, url: c.url, payload: c.payload as object | undefined });
  const body = res.json();
  const ok = res.statusCode === c.status && isDeepStrictEqual(body, c.body);
  if (!ok) failed++;
  console.log({ operationId, request: `${c.method} ${c.url}`, status: res.statusCode, location: res.headers.location ?? null, bodyEqualsExample: isDeepStrictEqual(body, c.body), ok });
  if (!ok) console.log(res.body);
}

// 参考: 検証の器の設定ごとの違いを見る。完了条件の外
const probes = [
  { name: '知らないキー coupon を足す', payload: { ...placeOrderRequest, coupon: 'X' } },
  { name: '数量を文字列 "2" にする', payload: { ...placeOrderRequest, lines: [{ productId: '01a0f4c2-c400-7a11-8b52-3c9d0e1f2a34', quantity: '2' }] } },
  { name: '連絡先メールアドレスを形の違う文字列にする', payload: { ...placeOrderRequest, contactEmail: 'not-an-email' } },
];
console.log('## 参考: リクエストの検証');
for (const p of probes) {
  const res = await app.inject({ method: 'POST', url: '/orders', payload: p.payload });
  console.log({ probe: p.name, status: res.statusCode, message: res.statusCode >= 400 ? res.json().message : null });
  // run-all.sh が期待と比べる行
  console.log(`probe ${p.name}: ${res.statusCode}`);
}

await app.close();
console.log(`## 結果: 操作の一致 ${sameOps ? 'OK' : 'NG'} / inject の対象 ${sameCalls ? 'OK' : 'NG'} / inject ${callIds.length - failed}/${callIds.length} OK`);
process.exitCode = sameOps && sameCalls && failed === 0 ? 0 : 1;
