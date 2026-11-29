/*
 * 在庫の集約 (app/domain/inventory.ts) の引き当てが、足りれば引き当てた後の在庫を返し、足りなければ在庫不足を返し、
 * どちらでも元の在庫を変えないことを確かめる。在庫が減ること・変わらないことは、1 周目の API に在庫を読む操作が無いので、
 * 実装のテストで確かめる (docs/getting-started.md の受け入れ条件の表)。このファイルはそのうち在庫の集約の分を受け持つ。
 */
import { describe, expect, it } from 'vitest';
import { ProductId } from '../app/domain/ids.ts';
import { Inventory } from '../app/domain/inventory.ts';
import { Quantity } from '../app/domain/quantity.ts';

const apple = ProductId.of('01a0f4c2-c400-7a11-8b52-3c9d0e1f2a34');
const container = ProductId.of('01a0f4c2-c7e8-7b22-a963-4dae1f203b45');

describe('在庫の引き当て', () => {
  it('在庫より少ない数量なら、引き当てた後の在庫を返す', () => {
    const result = Inventory.of(apple, Quantity.of(10)).allocate(Quantity.of(2));
    expect(result.ok && { productId: result.value.productId, quantity: result.value.quantity.value }).toEqual({
      productId: apple,
      quantity: 8,
    });
  });

  it('在庫と同じ数量なら引き当てられ、引き当てた後の在庫は 0 になる', () => {
    const result = Inventory.of(container, Quantity.of(3)).allocate(Quantity.of(3));
    expect(result.ok && result.value.quantity.value).toBe(0);
  });

  it('在庫より 1 つ多い数量では、その商品の在庫不足を返す', () => {
    const result = Inventory.of(container, Quantity.of(3)).allocate(Quantity.of(4));
    expect(result.ok ? undefined : result.error).toEqual({ kind: 'insufficientInventory', productId: container });
  });

  it('引き当てられても足りなくても、元の在庫の数量は変わらない', () => {
    const inventory = Inventory.of(apple, Quantity.of(10));
    inventory.allocate(Quantity.of(2));
    inventory.allocate(Quantity.of(11));
    expect(inventory.quantity.value).toBe(10);
  });

  it('りんご 2 個は足り、保存容器 4 個は足りないとき、保存容器だけが在庫不足になり、どちらの在庫も変わらない', () => {
    const inventories = [Inventory.of(apple, Quantity.of(10)), Inventory.of(container, Quantity.of(3))];
    const results = [inventories[0].allocate(Quantity.of(2)), inventories[1].allocate(Quantity.of(4))];
    expect(results.flatMap((r) => (r.ok ? [] : [r.error.productId]))).toEqual([container]);
    expect(inventories.map((i) => i.quantity.value)).toEqual([10, 3]);
  });

  it('在庫のインスタンスは、列挙できる自分のプロパティを持たない', () => {
    expect(Object.keys(Inventory.of(apple, Quantity.of(10)))).toEqual([]);
  });
});
