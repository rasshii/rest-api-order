/*
 * 注文 API のアプリ (app/) を、listen せずに inject で呼んで確かめる。応答の検証を足したアプリ (support/app.ts) を使うので、応答も仕様で確かめる。
 * 仕様は loadSpec で一時のファイルに束ねて読む (dist/ は読まない。元を直して束ね直し忘れると、古い仕様で通るため)。
 * ハンドラのクラスのメソッドが、対応表と仕様の operationId とそろうことも確かめる。
 * glue はハンドラの無い operationId でも警告なしで起動し、呼ばれたときに初めて 500 を返すので、起動できることは欠けが無いことの証しにならない。
 * 名前付きの例 order の無い仕様 (分けたままの仕様を渡したときに起きる) を渡すと、buildApp が、分けたままの仕様の疑いを言う誤りで落ちることも確かめる。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { parse } from 'yaml';
import { buildApp } from '../app/app.ts';
import { OrderHandlers } from '../app/handlers/order-handlers.ts';
import { buildTestApp } from './support/app.ts';
import { isRecord, loadSpec, specOperations } from './support/openapi.ts';

function read(path: string): string {
  return readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), 'utf8');
}

const loaded = loadSpec();
if (!isRecord(loaded)) throw new Error('束ねた仕様が、キーと値の組の文書でない');
const spec: Record<string, unknown> = loaded;
const order: unknown = JSON.parse(read('examples/orders/order.json'));
const placeOrderRequest: unknown = JSON.parse(read('examples/orders/place-order-request.json'));

let app: FastifyInstance;
beforeAll(async () => {
  app = await buildTestApp(spec);
});
afterAll(async () => {
  await app.close();
});

/**
 * 仕様の操作と、走査で拾えなかったもの (operationId の無い操作と、Path Item の知らないキー)。
 * operationProblems が空であることは、名前の集合の it が確かめる。ルートの it は operations だけを回るので、拾えなかった操作は見ない。
 */
const operationProblems: string[] = [];
const operations = specOperations(spec, operationProblems);

it('対応表の operationId・仕様の operationId・ハンドラのクラスのメソッドの名前が、同じ集合', () => {
  const table: unknown = parse(read('docs/api-design/operations.yaml'));
  const rows = isRecord(table) && Array.isArray(table.operations) ? table.operations.filter(isRecord) : [];
  const tableIds = rows.map((row) => String(row.operationId)).sort();
  const specIds = operations.map((operation) => operation.operationId).sort();
  const handlerNames = Object.getOwnPropertyNames(OrderHandlers.prototype).filter((name) => name !== 'constructor').sort();
  expect(operationProblems).toEqual([]);
  expect(tableIds.length).toBeGreaterThan(0);
  expect(specIds).toEqual(tableIds);
  expect(handlerNames).toEqual(tableIds);
});

it('仕様の操作ごとに、アプリがそのメソッドとパスのルートを持つ', () => {
  expect(operations.length).toBeGreaterThan(0);
  for (const { method, path } of operations) {
    // 仕様のパスの変数 ({orderId}) を、Fastify の書き方 (:orderId) にする
    const url = path.replace(/\{([^}]+)\}/g, ':$1');
    expect(app.hasRoute({ method, url }), `${method} ${path}`).toBe(true);
  }
});

it('注文するは、201 と、作った注文を指す Location と、仕様の例の注文を返す', async () => {
  const response = await app.inject({ method: 'POST', url: '/orders', payload: placeOrderRequest as object });
  expect(response.statusCode).toBe(201);
  expect(response.headers.location).toBe(`/orders/${(order as { orderId: string }).orderId}`);
  expect(response.json()).toEqual(order);
});

it('注文を確かめるは、200 と、仕様の例の注文を返す', async () => {
  const response = await app.inject({ method: 'GET', url: `/orders/${(order as { orderId: string }).orderId}` });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual(order);
});

it('名前付きの例 order の無い仕様を渡すと、buildApp が、分けたままの仕様の疑いを言う誤りで落ちる', async () => {
  const withoutExample = structuredClone(spec);
  const examples = isRecord(withoutExample.components) ? withoutExample.components.examples : undefined;
  if (!isRecord(examples) || !('order' in examples)) throw new Error('束ねた仕様に、名前付きの例 order が無い');
  delete examples.order;
  await expect(buildApp(withoutExample)).rejects.toThrow('openapi/ に分けたままの仕様を渡していないか');
});
