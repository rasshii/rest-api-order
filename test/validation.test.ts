/*
 * 注文 API のアプリ (app/) が、リクエストを仕様のスキーマで確かめることと、テストでは応答も仕様で確かめることを、inject で確かめる。
 * リクエストの検証は、知らないキーを取り除かず、型を変えず、最初に見つけた誤りだけを返す (表現の決まりと誤りの応答の決まり)。
 * 本文のスキーマに無いメディアタイプ (text/plain・Content-Type なし) は 415 で断る。Fastify は、本文のスキーマに当たらないメディアタイプの本文を検証しないため。
 * 応答の検証はテストでだけ足す。直列化だけでは、変えられる値は型を変えて返し、enum や pattern の外の値もそのまま返すため。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { buildApp } from '../app/app.ts';
import { Quantity } from '../app/domain/quantity.ts';
import { acceptancePreconditions } from '../app/infrastructure/catalog.ts';
import { buildTestApp } from './support/app.ts';
import { memoryDependencies } from './support/dependencies.ts';
import { isRecord, loadSpec } from './support/openapi.ts';

function read(path: string): string {
  return readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), 'utf8');
}

const loaded = loadSpec();
if (!isRecord(loaded)) throw new Error('束ねた仕様が、キーと値の組の文書でない');
const spec: Record<string, unknown> = loaded;
const request = JSON.parse(read('examples/orders/place-order-request.json')) as { contactEmail: string; lines: { productId: string; quantity: number }[] };
const order = JSON.parse(read('examples/orders/order.json')) as Record<string, unknown> & { orderId: string };
const line = request.lines[0];
/** 前提の商品を、在庫を多くして入れたもの。このファイルのテストは在庫を見ないので、受け付ける注文が続いても在庫不足にしない。 */
const catalog = acceptancePreconditions.map(({ product }) => ({ product, quantity: Quantity.of(1000) }));

let app: FastifyInstance;
beforeAll(async () => {
  app = await buildTestApp(spec, await memoryDependencies(catalog));
});
afterAll(async () => {
  await app.close();
});

function placeOrder(body: unknown, headers: Record<string, string> = { 'content-type': 'application/json' }) {
  return app.inject({ method: 'POST', url: '/orders', headers, ...(body === undefined ? {} : { payload: typeof body === 'string' ? body : JSON.stringify(body) }) });
}

/** 連絡先メールアドレスを length 文字にしたもの (ローカル部を伸ばす)。 */
function emailOfLength(length: number): string {
  const domain = '@example.com';
  return `${'a'.repeat(length - domain.length)}${domain}`;
}

it('知らないキーのある注文は、最上位でも注文明細の中でも、キーを取り除かずに 400 で断る', async () => {
  for (const body of [{ ...request, coupon: 'WELCOME10' }, { ...request, lines: [{ ...line, note: 'gift' }] }]) {
    const response = await placeOrder(body);
    expect(response.statusCode, JSON.stringify(body)).toBe(400);
    expect(response.json().message).toMatch(/must NOT have additional properties$/);
  }
});

it('数量を文字列や null にした注文は、型を変えずに 400 で断る', async () => {
  for (const quantity of ['2', null]) {
    const response = await placeOrder({ ...request, lines: [{ ...line, quantity }] });
    expect(response.statusCode, String(quantity)).toBe(400);
    expect(response.json().message).toBe('body/lines/0/quantity must be integer');
  }
});

it('連絡先メールアドレスは、メールアドレスの形で 254 文字までを受け付ける', async () => {
  expect((await placeOrder({ ...request, contactEmail: 'taro@localhost' })).statusCode).toBe(400);
  expect((await placeOrder({ ...request, contactEmail: emailOfLength(254) })).statusCode).toBe(201);
  const tooLong = await placeOrder({ ...request, contactEmail: emailOfLength(255) });
  expect(tooLong.statusCode).toBe(400);
  expect(tooLong.json().message).toBe('body/contactEmail must NOT have more than 254 characters');
});

it('本文の形の誤りが 2 つあっても、誤りの文は最初に見つけた 1 つだけ', async () => {
  const response = await placeOrder({ lines: [{ ...line, quantity: 0 }] });
  expect(response.statusCode).toBe(400);
  expect(response.json().message).toBe("body must have required property 'contactEmail'");
});

it('本文のスキーマに無いメディアタイプの注文は、Content-Type の無いものも本文の無いものも、415 で断り、Accept に application/json を返す', async () => {
  const cases: [string, Record<string, string>, unknown][] = [
    ['text/plain の本文', { 'content-type': 'text/plain' }, JSON.stringify(request)],
    ['Content-Type が無く本文がある', {}, JSON.stringify(request)],
    ['Content-Type も本文も無い', {}, undefined],
  ];
  for (const [label, headers, body] of cases) {
    const response = await placeOrder(body, headers);
    expect(response.statusCode, label).toBe(415);
    expect(response.headers.accept, label).toBe('application/json');
  }
});

it('Content-Type の type と subtype は大文字小文字を区別せず、パラメータは見ない', async () => {
  const response = await placeOrder(request, { 'content-type': 'Application/JSON; charset=utf-8' });
  expect(response.statusCode).toBe(201);
});

it('Content-Type が application/json で本文の無い注文は、本文が JSON として読めないものとして 400 で断る', async () => {
  const response = await placeOrder(undefined);
  expect(response.statusCode).toBe(400);
  expect(response.json().code).toBe('FST_ERR_CTP_EMPTY_JSON_BODY');
});

it('本文のスキーマの無い操作と、一覧に無いパスは、メディアタイプで断らない', async () => {
  // 注文が無いので、ハンドラまで届けば 404 (Order not found) になる。415 にならないことを見る。
  const get = await app.inject({ method: 'GET', url: `/orders/${order.orderId}`, headers: { 'content-type': 'text/plain' } });
  expect(get.statusCode).toBe(404);
  expect(get.json().message).toBe('Order not found');
  const unknownPath = await app.inject({ method: 'POST', url: '/nowhere', headers: { 'content-type': 'text/plain' }, payload: 'x' });
  expect(unknownPath.statusCode).toBe(404);
});

/**
 * 注文を確かめるの成功の応答の本文を、直列化と応答の検証の前に書き換える hook を足すための beforeRoutes。
 * ハンドラが仕様から外れた本文を返したときを作る。アプリ全体の preSerialization の hook は、ルートの hook (応答の検証) より先に呼ばれる。
 */
function breakingGetOrder(change: (body: Record<string, unknown>) => void) {
  return async (target: FastifyInstance) => {
    target.addHook('preSerialization', async (request, _reply, payload) => {
      if (request.method !== 'GET' || !isRecord(payload)) return payload;
      const changed = structuredClone(payload);
      change(changed);
      return changed;
    });
  };
}

/** 受け付けた注文を、注文を確かめるで読む。注文するの応答は書き換えない (hook は GET だけを書き換える)。 */
async function placeAndGet(target: FastifyInstance) {
  const placed = await target.inject({ method: 'POST', url: '/orders', payload: request });
  expect(placed.statusCode).toBe(201);
  return target.inject({ method: 'GET', url: String(placed.headers.location) });
}

it('テストのアプリは、仕様から外れた成功の応答を 500 にする', async () => {
  const broken = await buildTestApp(spec, await memoryDependencies(catalog), {
    beforeRoutes: breakingGetOrder((body) => {
      body.total = '3810';
    }),
  });
  try {
    const response = await placeAndGet(broken);
    expect(response.statusCode).toBe(500);
    expect(response.json().code).toBe('FST_RESPONSE_VALIDATION_FAILED_VALIDATION');
  } finally {
    await broken.close();
  }
});

it('応答の検証が無いと、直列化は変えられる値を変えて 200 で返し、変えられない値と必須のキーの欠けは 500 にする', async () => {
  const withoutValidation = async (change: (body: Record<string, unknown>) => void) =>
    buildApp(spec, await memoryDependencies(catalog), { beforeRoutes: breakingGetOrder(change) });
  const coerced = await withoutValidation((body) => {
    body.total = '3810';
  });
  const unconvertible = await withoutValidation((body) => {
    body.total = 'abc';
  });
  const missing = await withoutValidation((body) => {
    delete body.orderId;
  });
  try {
    const ok = await placeAndGet(coerced);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().total).toBe(3810);
    const notInteger = await placeAndGet(unconvertible);
    expect(notInteger.statusCode).toBe(500);
    expect(notInteger.json().message).toBe('The value "abc" cannot be converted to an integer.');
    const failed = await placeAndGet(missing);
    expect(failed.statusCode).toBe(500);
    expect(failed.json().message).toBe('"orderId" is required!');
  } finally {
    await coerced.close();
    await unconvertible.close();
    await missing.close();
  }
});
