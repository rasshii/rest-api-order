/*
 * アプリケーションサービス (app/application/order-service.ts) を、メモリ上のリポジトリと、決めた時計と注文 ID で確かめる。
 * HTTP を通さないので、ユースケースの手順と別の流れ (docs/requirements/use-cases.md) を、失敗の値と保存された集約で見る。
 * 失敗に並ぶ商品 ID の順は決まりにしていないので、集合で比べる。
 */
import { describe, expect, it } from 'vitest';
import { OrderService, type PlaceOrderCommand } from '../app/application/order-service.ts';
import { Amount } from '../app/domain/amount.ts';
import { ContactEmail } from '../app/domain/contact-email.ts';
import { OrderId, ProductId } from '../app/domain/ids.ts';
import { Product } from '../app/domain/product.ts';
import { Quantity } from '../app/domain/quantity.ts';
import { TaxRate } from '../app/domain/tax-rate.ts';
import { acceptancePreconditions, type CatalogEntry } from '../app/infrastructure/catalog.ts';
import { memoryDependencies, type MemoryDependencies } from './support/dependencies.ts';

const placedAt = new Date('2026-11-01T01:23:45.678Z');
const orderId = OrderId.of('01a194b4-978e-7c3a-9f21-6d4b8e2a1c05');
const [apple, container] = acceptancePreconditions.map((entry) => entry.product.productId);
const unregistered = ProductId.of('01a0f4c2-d1a0-7c33-b874-5ebf20314c56');
const email = ContactEmail.of('taro.test@example.com');

/** 受け入れ条件の前提の商品と在庫を入れ、注文日時と注文 ID を決めた依存と、そのサービス。 */
async function serviceWith(catalog: readonly CatalogEntry[] = acceptancePreconditions): Promise<{ service: OrderService; dependencies: MemoryDependencies }> {
  const dependencies = await memoryDependencies(catalog, { now: () => new Date(placedAt), generateOrderId: () => orderId });
  return { service: new OrderService(dependencies), dependencies };
}

function command(...lines: [ProductId, number][]): PlaceOrderCommand {
  return { contactEmail: email, lines: lines.map(([productId, quantity]) => ({ productId, quantity: Quantity.of(quantity) })) };
}

/** 商品 ID ごとの在庫の数量。 */
async function stock(dependencies: MemoryDependencies, ...productIds: ProductId[]): Promise<(number | undefined)[]> {
  return Promise.all(productIds.map(async (productId) => (await dependencies.inventories.findByProductId(productId))?.quantity.value));
}

describe('注文する', () => {
  it('受け入れ条件の注文を、受付の状態で、決めた注文 ID と注文日時で作り、単価と税率を写し、合計と消費税額を求め、在庫を減らして保存する', async () => {
    const { service, dependencies } = await serviceWith();
    const result = await service.placeOrder(command([apple, 2], [container, 1]));
    if (!result.ok) throw new Error(`注文が受け付けられなかった: ${JSON.stringify(result.error)}`);
    const order = result.value;
    expect(order.orderId).toBe(orderId);
    expect(order.status).toBe('PENDING');
    expect(order.placedAt).toEqual(placedAt);
    expect(order.lines.map((line) => [line.productId, line.quantity.value, line.unitPrice.value, line.taxRate.value])).toEqual([
      [apple, 2, 1080, 8],
      [container, 1, 1650, 10],
    ]);
    expect(order.total().value).toBe(3810);
    expect(order.taxAmount().value).toBe(310);
    expect(await stock(dependencies, apple, container)).toEqual([8, 2]);
    expect(await dependencies.orders.findById(orderId)).toBe(order);
  });

  it('登録されていない商品があれば、当たった商品をすべて返し、注文を記録せず、在庫も変えない', async () => {
    const other = ProductId.of('p-unregistered');
    const { service, dependencies } = await serviceWith();
    const result = await service.placeOrder(command([apple, 1], [unregistered, 1], [other, 1]));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe('unknownProduct');
    expect(result.error.kind === 'unknownProduct' ? [...result.error.productIds].sort() : []).toEqual([unregistered, other].sort());
    expect(await dependencies.orders.findById(orderId)).toBeUndefined();
    expect(await stock(dependencies, apple, container)).toEqual([10, 3]);
  });

  it.each([
    ['一部の商品', [[apple, 2], [container, 4]] as [ProductId, number][], [container]],
    ['どちらの商品も', [[apple, 11], [container, 4]] as [ProductId, number][], [apple, container]],
  ])('%sの在庫が足りなければ、足りない商品をすべて返し、注文を記録せず、どの在庫も変えない', async (_label, lines, expected) => {
    const { service, dependencies } = await serviceWith();
    const result = await service.placeOrder(command(...lines));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe('insufficientInventory');
    expect(result.error.kind === 'insufficientInventory' ? [...result.error.productIds].sort() : []).toEqual([...expected].sort());
    expect(await dependencies.orders.findById(orderId)).toBeUndefined();
    expect(await stock(dependencies, apple, container)).toEqual([10, 3]);
  });

  /*
   * 重なりは、前から読んで、前の注文明細と商品が重なった最初の注文明細の位置を返す (docs/api-design/problems.md の pointer の決まり)。
   * 本文は、同じ商品だけ・間に別の商品を挟む・別の商品も重なる・最初の重なりの後に新しい商品が来る、の 4 つ。
   */
  it.each([
    ['A, A, A', [apple, apple, apple], 1],
    ['A, B, A', [apple, container, apple], 2],
    ['A, B, B, A', [apple, container, container, apple], 2],
    ['A, A, B', [apple, apple, container], 1],
  ])('同じ商品の注文明細が重なれば (%s)、前の注文明細と商品が重なった最初の注文明細の位置を返し、注文を記録しない', async (_label, productIds, lineIndex) => {
    const { service, dependencies } = await serviceWith();
    const result = await service.placeOrder(command(...productIds.map((productId): [ProductId, number] => [productId, 1])));
    expect(result).toEqual({ ok: false, error: { kind: 'duplicateProduct', lineIndex } });
    expect(await dependencies.orders.findById(orderId)).toBeUndefined();
    expect(await stock(dependencies, apple, container)).toEqual([10, 3]);
  });

  it('重なりと登録されていない商品が両方あれば、先に確かめる重なりを返す', async () => {
    const { service } = await serviceWith();
    const result = await service.placeOrder(command([unregistered, 1], [apple, 1], [apple, 1]));
    expect(result).toEqual({ ok: false, error: { kind: 'duplicateProduct', lineIndex: 2 } });
  });

  it('登録された商品に在庫が無ければ (データの食い違い)、例外を投げ、注文を記録しない', async () => {
    const { service, dependencies } = await serviceWith();
    const orphan = Product.of(ProductId.of('p-without-inventory'), '在庫の無い商品', Amount.of(100), TaxRate.of(10));
    await dependencies.products.save(orphan);
    await expect(service.placeOrder(command([apple, 1], [orphan.productId, 1]))).rejects.toThrow('登録された商品に在庫が無い: p-without-inventory');
    expect(await dependencies.orders.findById(orderId)).toBeUndefined();
    expect(await stock(dependencies, apple)).toEqual([10]);
  });

  it('合計が 2 の 53 乗以上になる注文は、RangeError を投げ、注文を記録せず、在庫も変えない', async () => {
    // 商品ごとの在庫と価格の積は 2 の 52 乗で、2 つとも在庫いっぱいに頼むと合計が 2 の 53 乗になる。
    // 前提の商品と在庫を入れる関数 (registerCatalog) はこの登録を断るので、テストはリポジトリに直に入れる。
    const large = (productId: string): CatalogEntry => ({
      product: Product.of(ProductId.of(productId), productId, Amount.of(2 ** 30), TaxRate.of(10)),
      quantity: Quantity.of(2 ** 22),
    });
    const { service, dependencies } = await serviceWith([large('p-large-1'), large('p-large-2')]);
    const ids = [ProductId.of('p-large-1'), ProductId.of('p-large-2')];
    await expect(service.placeOrder(command([ids[0], 2 ** 22], [ids[1], 2 ** 22]))).rejects.toThrow(RangeError);
    expect(await dependencies.orders.findById(orderId)).toBeUndefined();
    expect(await stock(dependencies, ...ids)).toEqual([2 ** 22, 2 ** 22]);
  });

  it('在庫が 1 の商品に、1 個の注文を同時に 2 つ流すと、受け付けるのは 1 つだけで、もう 1 つは在庫不足になる', async () => {
    const one: CatalogEntry = { product: acceptancePreconditions[0].product, quantity: Quantity.of(1) };
    const dependencies = await memoryDependencies([one], { generateOrderId: OrderId.generate });
    const service = new OrderService(dependencies);
    const results = await Promise.all([service.placeOrder(command([apple, 1])), service.placeOrder(command([apple, 1]))]);
    expect(results.map((result) => result.ok).sort()).toEqual([false, true]);
    expect(results.find((result) => !result.ok)).toEqual({ ok: false, error: { kind: 'insufficientInventory', productIds: [apple] } });
    expect(await stock(dependencies, apple)).toEqual([0]);
  });

  it('同時に流した注文の 1 つが例外を投げても、次の注文は流れる', async () => {
    const { service, dependencies } = await serviceWith();
    await dependencies.products.save(Product.of(ProductId.of('p-without-inventory'), '在庫の無い商品', Amount.of(100), TaxRate.of(10)));
    const [failed, placed] = await Promise.allSettled([
      service.placeOrder(command([ProductId.of('p-without-inventory'), 1])),
      service.placeOrder(command([apple, 1])),
    ]);
    expect(failed.status).toBe('rejected');
    expect(placed.status === 'fulfilled' && placed.value.ok).toBe(true);
    expect(await stock(dependencies, apple)).toEqual([9]);
  });

  it('注文日時と注文 ID は、境界の中で読む (前の注文の終わりを待った後の、受け付けた時刻にする)', async () => {
    let inside = false;
    const readInside: boolean[] = [];
    const base = await memoryDependencies(acceptancePreconditions);
    const service = new OrderService({
      ...base,
      transaction: {
        async run<T>(work: () => Promise<T>): Promise<T> {
          inside = true;
          try {
            return await work();
          } finally {
            inside = false;
          }
        },
      },
      now: () => {
        readInside.push(inside);
        return new Date(placedAt);
      },
      generateOrderId: () => {
        readInside.push(inside);
        return orderId;
      },
    });
    const result = await service.placeOrder(command([apple, 1]));
    expect(result.ok).toBe(true);
    expect(readInside).toEqual([true, true]);
  });
});

describe('注文を確かめる', () => {
  it('受け付けた注文を、注文 ID で返す', async () => {
    const { service } = await serviceWith();
    const placed = await service.placeOrder(command([apple, 2], [container, 1]));
    if (!placed.ok) throw new Error('注文が受け付けられなかった');
    // 注文のフィールドは # で列挙されず、toEqual はどの 2 つの注文も等しいとみなすので、同じインスタンスかを見る。
    const found = await service.getOrder(orderId);
    expect(found.ok).toBe(true);
    expect(found.ok && found.value).toBe(placed.value);
  });

  it('その注文 ID の注文が無ければ、注文が無いことを返す (形の合わない注文 ID と、大文字にした注文 ID も)', async () => {
    const { service } = await serviceWith();
    const placed = await service.placeOrder(command([apple, 1]));
    expect(placed.ok).toBe(true);
    for (const value of ['01a194b4-978e-7c3a-9f21-6d4b8e2a1c06', 'not-a-uuid', orderId.toUpperCase()]) {
      expect(await service.getOrder(OrderId.of(value)), value).toEqual({ ok: false, error: { kind: 'orderNotFound' } });
    }
  });
});
