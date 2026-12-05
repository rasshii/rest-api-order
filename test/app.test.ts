/*
 * 注文 API のアプリ (app/) を、listen せずに inject で呼んで確かめる。応答の検証を足したアプリ (support/app.ts) を使うので、応答も仕様で確かめる。
 * 仕様は loadSpec で一時のファイルに束ねて読む (dist/ は読まない。元を直して束ね直し忘れると、古い仕様で通るため)。
 * ハンドラのクラスのメソッドが、対応表と仕様の operationId とそろうことも確かめる。
 * glue はハンドラの無い operationId でも警告なしで起動し、呼ばれたときに初めて 500 を返すので、起動できることは欠けが無いことの証しにならない。
 * 注文するの失敗と注文が無いことは、ステータスコードと問題の型 (type) を確かめる。問題の詳細の中身は test/failures.test.ts が確かめる。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, expect, it } from 'vitest';
import { parse } from 'yaml';
import { buildApp } from '../app/app.ts';
import type { InventoryRepository } from '../app/application/repositories.ts';
import { Amount } from '../app/domain/amount.ts';
import { OrderId, ProductId } from '../app/domain/ids.ts';
import type { Inventory } from '../app/domain/inventory.ts';
import { Product } from '../app/domain/product.ts';
import { Quantity } from '../app/domain/quantity.ts';
import { TaxRate } from '../app/domain/tax-rate.ts';
import { acceptancePreconditions, type CatalogEntry } from '../app/infrastructure/catalog.ts';
import { OrderHandlers } from '../app/handlers/order-handlers.ts';
import { buildTestApp } from './support/app.ts';
import { memoryDependencies, type MemoryDependencies } from './support/dependencies.ts';
import { isRecord, loadSpec, specOperations } from './support/openapi.ts';

function read(path: string): string {
  return readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), 'utf8');
}

const loaded = loadSpec();
if (!isRecord(loaded)) throw new Error('束ねた仕様が、キーと値の組の文書でない');
const spec: Record<string, unknown> = loaded;
const order = JSON.parse(read('examples/orders/order.json')) as { orderId: string; placedAt: string };
const placeOrderRequest = JSON.parse(read('examples/orders/place-order-request.json')) as {
  contactEmail: string;
  lines: { productId: string; quantity: number }[];
};
const [apple, container] = acceptancePreconditions.map((entry) => entry.product.productId);
const unregistered = '01a0f4c2-d1a0-7c33-b874-5ebf20314c56';

const apps: FastifyInstance[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

/**
 * 商品と在庫を入れたテストのアプリ。時計と注文 ID は、渡さなければ仕様の例の注文と同じ値に決める
 * (決めた注文 ID は 1 つなので、注文を 2 つ以上受け付けるテストは generateOrderId を渡す)。
 */
async function appWith(
  catalog: readonly CatalogEntry[] = acceptancePreconditions,
  options: { generateOrderId?: () => OrderId } = {},
): Promise<{ app: FastifyInstance; dependencies: MemoryDependencies }> {
  const dependencies = await memoryDependencies(catalog, {
    now: () => new Date(order.placedAt),
    generateOrderId: () => OrderId.of(order.orderId),
    ...options,
  });
  const app = await buildTestApp(spec, dependencies);
  apps.push(app);
  return { app, dependencies };
}

function placeOrder(app: FastifyInstance, body: unknown) {
  return app.inject({ method: 'POST', url: '/orders', payload: body as object });
}

/** 価格 1 円・税率 10%・在庫 quantity の商品。 */
function entry(productId: string, quantity: number): CatalogEntry {
  return { product: Product.of(ProductId.of(productId), productId, Amount.of(1), TaxRate.of(10)), quantity: Quantity.of(quantity) };
}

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

it('仕様の操作ごとに、アプリがそのメソッドとパスのルートを持つ', async () => {
  const { app } = await appWith();
  expect(operations.length).toBeGreaterThan(0);
  for (const { method, path } of operations) {
    // 仕様のパスの変数 ({orderId}) を、Fastify の書き方 (:orderId) にする
    const url = path.replace(/\{([^}]+)\}/g, ':$1');
    expect(app.hasRoute({ method, url }), `${method} ${path}`).toBe(true);
  }
});

it('注文するは、201 と、作った注文を指す Location と、注文の表現を返す (注文日時と注文 ID を例の値に決めると、例の注文と同じ)', async () => {
  const { app } = await appWith();
  const response = await placeOrder(app, placeOrderRequest);
  expect(response.statusCode).toBe(201);
  expect(response.headers.location).toBe(`/orders/${order.orderId}`);
  expect(response.json()).toEqual(order);
});

it('注文を確かめるは、受け付けた注文を、Location の URL で 200 と注文の表現で返す', async () => {
  const { app } = await appWith(acceptancePreconditions, { generateOrderId: OrderId.generate });
  const placed = await placeOrder(app, placeOrderRequest);
  expect(placed.statusCode).toBe(201);
  const response = await app.inject({ method: 'GET', url: String(placed.headers.location) });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual(placed.json());
});

it('無い注文 ID では、注文を確かめるが 404 と問題の型 order-not-found を返す', async () => {
  const { app } = await appWith();
  const response = await app.inject({ method: 'GET', url: `/orders/${order.orderId}` });
  expect(response.statusCode).toBe(404);
  expect(response.json().type).toBe('/problems/order-not-found');
});

it.each([
  ['登録されていない商品がある', [{ productId: apple, quantity: 1 }, { productId: unregistered, quantity: 1 }], '/problems/unknown-product'],
  ['在庫が数量より少ない商品がある', [{ productId: container, quantity: 4 }], '/problems/insufficient-inventory'],
  ['同じ商品の注文明細が 2 つある', [{ productId: apple, quantity: 1 }, { productId: apple, quantity: 1 }], '/problems/invalid-request'],
])('%s注文は、400 と問題の型で断り、注文を記録しない', async (_label, lines, type) => {
  const { app, dependencies } = await appWith();
  const response = await placeOrder(app, { contactEmail: placeOrderRequest.contactEmail, lines });
  expect(response.statusCode).toBe(400);
  expect(response.json().type).toBe(type);
  expect(await dependencies.orders.findById(OrderId.of(order.orderId))).toBeUndefined();
});

it('注文明細の上限は 100 で、100 の注文は受け付け、101 の注文は仕様の検証が断る', async () => {
  const productIds = Array.from({ length: 101 }, (_, index) => `p-${String(index).padStart(3, '0')}`);
  const { app } = await appWith(productIds.map((productId) => entry(productId, 1)));
  const lines = productIds.map((productId) => ({ productId, quantity: 1 }));
  const hundred = await placeOrder(app, { contactEmail: placeOrderRequest.contactEmail, lines: lines.slice(0, 100) });
  expect(hundred.statusCode).toBe(201);
  expect(hundred.json().lines).toHaveLength(100);
  const hundredOne = await placeOrder(app, { contactEmail: placeOrderRequest.contactEmail, lines });
  expect(hundredOne.statusCode).toBe(400);
  expect(hundredOne.json().type).toBe('/problems/invalid-request');
  expect(hundredOne.json().errors).toEqual([{ pointer: '/lines', detail: 'Must have 1 to 100 lines.' }]);
});

/**
 * 在庫を読んでから、少し待って返すリポジトリ。同時の 2 つの注文が、在庫を読んでから保存するまでの間に重なるようにする。
 * 待たない形だと、サービスを直に呼ぶ order-service.test.ts の同時の注文の it と違い、HTTP から送った 2 件の読みが重ならず、注文するを 1 つずつ流さなくても通る。
 * 待ってから読む形でも、同じく通る。
 */
class SlowInventories implements InventoryRepository {
  readonly #inner: InventoryRepository;

  constructor(inner: InventoryRepository) {
    this.#inner = inner;
  }

  async findByProductId(productId: ProductId): Promise<Inventory | undefined> {
    const inventory = await this.#inner.findByProductId(productId);
    await new Promise((resolve) => setTimeout(resolve, 20));
    return inventory;
  }

  save(inventory: Inventory): Promise<void> {
    return this.#inner.save(inventory);
  }
}

it('在庫が 1 の商品に、1 個の注文を同時に 2 件送ると、受け付けるのは 1 件だけ (機能でない要件)', async () => {
  const dependencies = await memoryDependencies([entry(apple, 1)]);
  const app = await buildTestApp(spec, { ...dependencies, inventories: new SlowInventories(dependencies.inventories) });
  apps.push(app);
  const body = { contactEmail: placeOrderRequest.contactEmail, lines: [{ productId: apple, quantity: 1 }] };
  const responses = await Promise.all([placeOrder(app, body), placeOrder(app, body)]);
  expect(responses.map((response) => response.statusCode).sort()).toEqual([201, 400]);
  expect(responses.find((response) => response.statusCode === 400)?.json().type).toBe('/problems/insufficient-inventory');
  expect((await dependencies.inventories.findByProductId(ProductId.of(apple)))?.quantity.value).toBe(0);
});

it('束ねていない仕様 (外のファイルの $ref のまま) を渡すと、buildApp が glue の誤りで落ちる', async () => {
  const dependencies = await memoryDependencies(acceptancePreconditions);
  await expect(buildApp(parse(read('openapi/openapi.yaml')), dependencies)).rejects.toThrow(
    "'specification' parameter must contain a valid specification of a supported OpenApi version",
  );
});
