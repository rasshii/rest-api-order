/*
 * 注文の集約 (app/domain/order.ts) が、不変条件と注文日時が日時であることを作るときに確かめ (誤りの文に連絡先メールアドレスを入れない)、
 * 渡した値を外から変えられない形で持ち、合計と消費税額をドメインモデルの求め方で求め、2 の 53 乗以上になる合計を断ることを確かめる。
 * 合計と消費税額は、examples/domain/tax-calculation.json の計算例を入力にする。計算例そのものの値は、
 * test/tax-calculation.test.ts が注文のコードと別の計算で確かめる。値オブジェクトは toEqual で比べず、value で比べる。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Amount } from '../app/domain/amount.ts';
import { ContactEmail } from '../app/domain/contact-email.ts';
import { OrderId, ProductId } from '../app/domain/ids.ts';
import { Order } from '../app/domain/order.ts';
import { OrderLine } from '../app/domain/order-line.ts';
import { Quantity } from '../app/domain/quantity.ts';
import { TaxRate } from '../app/domain/tax-rate.ts';

interface ExampleLine {
  productId: string;
  unitPrice: number;
  quantity: number;
  taxRate: number;
}

interface Example {
  title: string;
  lines: ExampleLine[];
  total: number;
  taxAmount: number;
}

/** 計算例の形は test/tax-calculation.test.ts が確かめるので、ここでは読むだけにする。 */
const examples = (
  JSON.parse(readFileSync(fileURLToPath(new URL('../examples/domain/tax-calculation.json', import.meta.url)), 'utf8')) as {
    examples: Example[];
  }
).examples;

const orderId = OrderId.of('01a194b4-978e-7c3a-9f21-6d4b8e2a1c05');
const placedAt = new Date('2026-11-01T01:23:45.678Z');
const contactEmail = ContactEmail.of('taro.test@example.com');
const apple = ProductId.of('01a0f4c2-c400-7a11-8b52-3c9d0e1f2a34');
const container = ProductId.of('01a0f4c2-c7e8-7b22-a963-4dae1f203b45');

function line(productId: ProductId, quantity: number, unitPrice: number, taxRate: number): OrderLine {
  return OrderLine.of(productId, Quantity.of(quantity), Amount.of(unitPrice), TaxRate.of(taxRate));
}

function place(lines: OrderLine[]): Order {
  return Order.place(orderId, placedAt, contactEmail, lines);
}

/** make が投げた誤りの文。投げなければ空の文字列。 */
function messageOf(make: () => unknown): string {
  try {
    make();
    return '';
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

describe('注文する', () => {
  it('受付の状態で、渡した注文 ID・注文日時・連絡先メールアドレス・注文明細を持つ注文を作る', () => {
    const order = place([line(apple, 2, 1080, 8), line(container, 1, 1650, 10)]);
    expect(order.orderId).toBe(orderId);
    expect(order.status).toBe('PENDING');
    expect(order.placedAt.toISOString()).toBe('2026-11-01T01:23:45.678Z');
    expect(order.contactEmail.value).toBe('taro.test@example.com');
    expect(order.lines.map((l) => l.productId)).toEqual([apple, container]);
  });

  it('注文明細が無いと、RangeError を投げる', () => {
    expect(() => place([])).toThrow(RangeError);
  });

  it('同じ商品の注文明細が 2 つあると、離れていても RangeError を投げる', () => {
    expect(() => place([line(apple, 1, 1080, 8), line(container, 1, 1650, 10), line(apple, 2, 1080, 8)])).toThrow(RangeError);
  });

  it('数量が 0 の注文明細があると、RangeError を投げる', () => {
    expect(() => place([line(apple, 1, 1080, 8), line(container, 0, 1650, 10)])).toThrow(RangeError);
  });

  it('日時でない注文日時 (Invalid Date) では、RangeError を投げる', () => {
    expect(() => Order.place(orderId, new Date('not a date'), contactEmail, [line(apple, 1, 1080, 8)])).toThrow(RangeError);
  });

  it('断るときの誤りの文に、連絡先メールアドレスを入れない', () => {
    const messages = [
      () => place([]),
      () => place([line(apple, 1, 1080, 8), line(apple, 1, 1080, 8)]),
      () => place([line(apple, 0, 1080, 8)]),
      () => Order.place(orderId, new Date('not a date'), contactEmail, [line(apple, 1, 1080, 8)]),
    ].map(messageOf);
    expect(messages.every((message) => message !== '')).toBe(true);
    expect(messages.filter((message) => message.includes('taro.test@example.com'))).toEqual([]);
  });
});

describe('注文の中身を外から変えられない', () => {
  it('渡した注文明細の配列を後で変えても、注文の注文明細は変わらない', () => {
    const lines = [line(apple, 2, 1080, 8)];
    const order = place(lines);
    lines.push(line(container, 1, 1650, 10));
    expect(order.lines).toHaveLength(1);
  });

  it('読んだ注文明細の配列に要素を足すと、TypeError になる', () => {
    const order = place([line(apple, 2, 1080, 8)]);
    expect(() => (order.lines as OrderLine[]).push(line(container, 1, 1650, 10))).toThrow(TypeError);
  });

  it('読んだ注文日時を書き換えても、注文の注文日時は変わらない', () => {
    const order = place([line(apple, 2, 1080, 8)]);
    order.placedAt.setTime(0);
    expect(order.placedAt.toISOString()).toBe('2026-11-01T01:23:45.678Z');
  });

  it('渡した注文日時を後で書き換えても、注文の注文日時は変わらない', () => {
    const at = new Date('2026-11-01T01:23:45.678Z');
    const order = Order.place(orderId, at, contactEmail, [line(apple, 2, 1080, 8)]);
    at.setTime(0);
    expect(order.placedAt.toISOString()).toBe('2026-11-01T01:23:45.678Z');
  });

  it('注文のインスタンスは、列挙できる自分のプロパティを持たない', () => {
    expect(Object.keys(place([line(apple, 2, 1080, 8)]))).toEqual([]);
  });
});

describe('合計と消費税額', () => {
  for (const example of examples) {
    it(`計算例「${example.title}」の注文明細の注文は、計算例の合計と消費税額を持つ`, () => {
      const order = place(example.lines.map((l) => line(ProductId.of(l.productId), l.quantity, l.unitPrice, l.taxRate)));
      expect({ total: order.total().value, taxAmount: order.taxAmount().value }).toEqual({
        total: example.total,
        taxAmount: example.taxAmount,
      });
    });
  }

  it('合計 × 税率が 2 の 53 乗を超えても、消費税額は 1 円未満を切り捨てた正確な額になる', () => {
    // 1801945520216721 × 10 は 2 の 53 乗を超え、number で掛けて割ると、Math.floor でも剰余を引く形でも、整数のまま正確な額と食い違う。
    const order = place([line(apple, 1, 1801945520216721, 10)]);
    expect(order.taxAmount().value).toBe(Number((1801945520216721n * 10n) / 110n));
  });

  it('単価と数量の積や、注文明細の額の和が 2 の 53 乗以上になる注文では、合計を求めるときに RangeError を投げる', () => {
    expect(() => place([line(apple, 2, Number.MAX_SAFE_INTEGER, 8)]).total()).toThrow(RangeError);
    expect(() => place([line(apple, 1, Number.MAX_SAFE_INTEGER, 8), line(container, 1, 1, 10)]).total()).toThrow(RangeError);
  });
});
