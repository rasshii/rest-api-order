/*
 * docs/requirements/stories.md の受け入れ条件を、実装したアプリに HTTP (inject) で送って確かめる。
 * describe の名前はストーリーの名前と、テストの名前は受け入れ条件の見出しの文と同じにする (requirements.test.ts が確かめる)。
 * Then と And の文ごとに、応答か、テストのアプリに渡したリポジトリ (在庫と注文) を確かめる (注釈はその文)。応答は、応答の検証を足したアプリ (support/app.ts) が仕様のスキーマでも確かめる。
 * 前提の商品と在庫は、アプリの起動の入口 (server.ts) と同じ acceptancePreconditions から入れる。
 * 在庫が減ること・変わらないことは、1 周目の API に在庫を読む操作が無いので、テストのアプリに渡したメモリ上のリポジトリから読む。
 * 問題の詳細の title とトップレベルの detail の文は test/failures.test.ts が確かめる。ここでは、購入者が何が誤りかを分かる部分 (問題の型・商品の ID・errors の位置と、その位置に決めた文) を見る。
 */
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { OrderId, ProductId } from '../app/domain/ids.ts';
import { duplicateProductDetail, fieldDetails } from '../app/handlers/problems.ts';
import { acceptancePreconditions } from '../app/infrastructure/catalog.ts';
import { buildTestApp } from './support/app.ts';
import { memoryDependencies, type MemoryDependencies } from './support/dependencies.ts';
import { isRecord, loadSpec } from './support/openapi.ts';

const loaded = loadSpec();
if (!isRecord(loaded)) throw new Error('束ねた仕様が、キーと値の組の文書でない');
const spec: Record<string, unknown> = loaded;

/** 受け入れ条件の前提の商品の ID。名前で引く (前提の並びが変わっても、りんごと保存容器を取り違えない)。 */
function productIdOf(name: string): string {
  const found = acceptancePreconditions.find((entry) => entry.product.name === name);
  if (found === undefined) throw new Error(`受け入れ条件の前提に ${name} が無い`);
  return found.product.productId;
}

const apple = productIdOf('りんご');
const container = productIdOf('保存容器');
const contactEmail = 'taro.test@example.com';
/** 登録されていない商品の ID (仕様の例 examples/problems/unknown-product.json と同じ値)。 */
const unregistered = '01a0f4c2-d1a0-7c33-b874-5ebf20314c56';
/** テストのアプリが作る注文の注文 ID。決めた値にして、注文が作られなかったことを、この ID の注文が無いことで確かめる。 */
const orderId = '01a194b4-978e-7c3a-9f21-6d4b8e2a1c05';
/** 「受け付けた注文を、注文 ID で確かめられる」の注文日時。テストのアプリの時計は、いつもこの時刻を返す。 */
const placedAt = '2026-11-01T01:23:45.678Z';

const apps: FastifyInstance[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

/** 受け入れ条件の前提の商品と在庫を入れたテストのアプリ。時計と注文 ID は、上の決めた値にする。 */
async function preconditionApp(): Promise<{ app: FastifyInstance; dependencies: MemoryDependencies }> {
  const dependencies = await memoryDependencies(acceptancePreconditions, {
    now: () => new Date(placedAt),
    generateOrderId: () => OrderId.of(orderId),
  });
  const app = await buildTestApp(spec, dependencies);
  apps.push(app);
  return { app, dependencies };
}

function placeOrder(app: FastifyInstance, body: object): Promise<LightMyRequestResponse> {
  return app.inject({ method: 'POST', url: '/orders', payload: body });
}

function findOrder(app: FastifyInstance, id: string): Promise<LightMyRequestResponse> {
  return app.inject({ method: 'GET', url: `/orders/${id}` });
}

async function inventoryOf(dependencies: MemoryDependencies, productId: string): Promise<number | undefined> {
  return (await dependencies.inventories.findByProductId(ProductId.of(productId)))?.quantity.value;
}

/** 注文が作られなかったこと: 400 で断り、注文を指す Location を返さず、決めた注文 ID の注文を記録していない。 */
async function expectNotPlaced(dependencies: MemoryDependencies, response: LightMyRequestResponse): Promise<void> {
  expect(response.statusCode).toBe(400);
  expect(response.headers.location).toBeUndefined();
  expect(await dependencies.orders.findById(OrderId.of(orderId))).toBeUndefined();
}

type OrderBody = { orderId: string; status: string; placedAt: string; contactEmail: string; lines: { productId: string; quantity: number; unitPrice: number }[]; total: number; taxAmount: number };

describe('注文する', () => {
  it('在庫のある商品を注文すると、注文が受け付けられる', async () => {
    const { app, dependencies } = await preconditionApp();
    const response = await placeOrder(app, { contactEmail, lines: [{ productId: apple, quantity: 2 }, { productId: container, quantity: 1 }] });
    // 注文が受付の状態で作られ、注文 ID が返る
    expect(response.statusCode).toBe(201);
    const body = response.json<OrderBody>();
    expect(body.status).toBe('PENDING');
    expect(body.orderId).toBe(orderId);
    expect(response.headers.location).toBe(`/orders/${orderId}`);
    expect((await dependencies.orders.findById(OrderId.of(orderId)))?.status).toBe('PENDING');
    // 注文明細は 2 つで、単価はりんごが 1,080 円、保存容器が 1,650 円
    expect(body.lines.map((line) => [line.productId, line.unitPrice])).toEqual([[apple, 1080], [container, 1650]]);
    // 合計は 3,810 円、消費税額は 310 円
    expect([body.total, body.taxAmount]).toEqual([3810, 310]);
    // 在庫は、りんごが 8、保存容器が 2 になる
    expect([await inventoryOf(dependencies, apple), await inventoryOf(dependencies, container)]).toEqual([8, 2]);
  });

  it('在庫より多い数量を頼むと、注文は受け付けられない', async () => {
    const { app, dependencies } = await preconditionApp();
    const response = await placeOrder(app, { contactEmail, lines: [{ productId: container, quantity: 4 }] });
    // 注文は作られない
    await expectNotPlaced(dependencies, response);
    // 在庫が足りない商品が保存容器だと分かる
    expect(response.json()).toMatchObject({ type: '/problems/insufficient-inventory', productIds: [container] });
    // 保存容器の在庫は 3 のまま
    expect(await inventoryOf(dependencies, container)).toBe(3);
  });

  it('一部の商品の在庫が足りないと、注文全体が受け付けられない', async () => {
    const { app, dependencies } = await preconditionApp();
    const response = await placeOrder(app, { contactEmail, lines: [{ productId: apple, quantity: 2 }, { productId: container, quantity: 4 }] });
    // 注文は作られない
    await expectNotPlaced(dependencies, response);
    // 在庫が足りない商品が保存容器だと分かる
    expect(response.json()).toMatchObject({ type: '/problems/insufficient-inventory', productIds: [container] });
    // 在庫は、りんごが 10、保存容器が 3 のまま
    expect([await inventoryOf(dependencies, apple), await inventoryOf(dependencies, container)]).toEqual([10, 3]);
  });

  it('登録されていない商品を頼むと、注文は受け付けられない', async () => {
    const { app, dependencies } = await preconditionApp();
    const response = await placeOrder(app, { contactEmail, lines: [{ productId: apple, quantity: 1 }, { productId: unregistered, quantity: 1 }] });
    // 注文は作られない
    await expectNotPlaced(dependencies, response);
    // どの商品が登録されていないかが分かる
    expect(response.json()).toMatchObject({ type: '/problems/unknown-product', productIds: [unregistered] });
    // りんごの在庫は 10 のまま
    expect(await inventoryOf(dependencies, apple)).toBe(10);
  });

  it('数量が 1 より小さい注文明細があると、注文は受け付けられない', async () => {
    const { app, dependencies } = await preconditionApp();
    const response = await placeOrder(app, { contactEmail, lines: [{ productId: apple, quantity: 0 }] });
    // 注文は作られない
    await expectNotPlaced(dependencies, response);
    // どの注文明細の数量が誤りかが分かる
    expect(response.json()).toMatchObject({ type: '/problems/invalid-request', errors: [{ pointer: '/lines/0/quantity' }] });
  });

  it('注文明細が 1 つも無いと、注文は受け付けられない', async () => {
    const { app, dependencies } = await preconditionApp();
    const response = await placeOrder(app, { contactEmail, lines: [] });
    // 注文は作られない
    await expectNotPlaced(dependencies, response);
    // 注文明細が無いことが分かる
    expect(response.json()).toMatchObject({ type: '/problems/invalid-request', errors: [{ pointer: '/lines', detail: fieldDetails['/lines'] }] });
  });

  it('同じ商品の注文明細が 2 つあると、注文は受け付けられない', async () => {
    const { app, dependencies } = await preconditionApp();
    const response = await placeOrder(app, { contactEmail, lines: [{ productId: apple, quantity: 1 }, { productId: apple, quantity: 1 }] });
    // 注文は作られない
    await expectNotPlaced(dependencies, response);
    // 同じ商品の注文明細が 2 つあることが分かる
    expect(response.json()).toMatchObject({
      type: '/problems/invalid-request',
      errors: [{ pointer: '/lines/1/productId', detail: duplicateProductDetail }],
    });
    // りんごの在庫は 10 のまま
    expect(await inventoryOf(dependencies, apple)).toBe(10);
  });

  it('連絡先メールアドレスが無いと、注文は受け付けられない', async () => {
    const { app, dependencies } = await preconditionApp();
    const response = await placeOrder(app, { lines: [{ productId: apple, quantity: 1 }] });
    // 注文は作られない
    await expectNotPlaced(dependencies, response);
    // 連絡先メールアドレスが無いことが分かる
    expect(response.json()).toMatchObject({ type: '/problems/invalid-request', errors: [{ pointer: '/contactEmail', detail: 'Is required.' }] });
  });

  it('連絡先メールアドレスの形が正しくないと、注文は受け付けられない', async () => {
    const { app, dependencies } = await preconditionApp();
    const response = await placeOrder(app, { contactEmail: 'taro.test.example.com', lines: [{ productId: apple, quantity: 1 }] });
    // 注文は作られない
    await expectNotPlaced(dependencies, response);
    // 連絡先メールアドレスの形が正しくないことが分かる
    expect(response.json()).toMatchObject({
      type: '/problems/invalid-request',
      errors: [{ pointer: '/contactEmail', detail: fieldDetails['/contactEmail'] }],
    });
  });
});

describe('注文を確かめる', () => {
  it('受け付けた注文を、注文 ID で確かめられる', async () => {
    const { app } = await preconditionApp();
    const placed = await placeOrder(app, { contactEmail, lines: [{ productId: apple, quantity: 2 }, { productId: container, quantity: 1 }] });
    expect(placed.statusCode).toBe(201);
    const response = await findOrder(app, placed.json<OrderBody>().orderId);
    expect(response.statusCode).toBe(200);
    const body = response.json<OrderBody>();
    // 状態は受付
    expect(body.status).toBe('PENDING');
    // 注文日時は、2026 年 11 月 1 日 01:23:45.678 (UTC)
    expect(body.placedAt).toBe(placedAt);
    // 注文明細は、りんご 2 個 (単価 1,080 円) と保存容器 1 個 (単価 1,650 円)
    expect(body.lines.map((line) => [line.productId, line.quantity, line.unitPrice])).toEqual([[apple, 2, 1080], [container, 1, 1650]]);
    // 合計は 3,810 円、消費税額は 310 円
    expect([body.total, body.taxAmount]).toEqual([3810, 310]);
    // 連絡先メールアドレスは taro.test@example.com
    expect(body.contactEmail).toBe(contactEmail);
  });

  it('無い注文 ID では、注文が見つからない', async () => {
    const { app } = await preconditionApp();
    const response = await findOrder(app, orderId);
    // 注文が見つからないと分かる
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ type: '/problems/order-not-found' });
  });
});
