/*
 * テストが使う、アプリケーションサービスの依存。メモリ上のリポジトリに商品と在庫を直に入れる。
 * 前提の商品と在庫を入れる関数 (registerCatalog) の確かめ (在庫と価格の積の和) を通さないので、テストは大きな在庫も入れられる。
 */
import type { OrderServiceDependencies } from '../../app/application/order-service.ts';
import { OrderId } from '../../app/domain/ids.ts';
import { Inventory } from '../../app/domain/inventory.ts';
import type { CatalogEntry } from '../../app/infrastructure/catalog.ts';
import { MemoryInventoryRepository, MemoryOrderRepository, MemoryProductRepository } from '../../app/infrastructure/memory-repositories.ts';
import { SerialTransactionBoundary } from '../../app/infrastructure/serial-transaction-boundary.ts';

export type MemoryDependencies = OrderServiceDependencies & {
  readonly orders: MemoryOrderRepository;
  readonly products: MemoryProductRepository;
  readonly inventories: MemoryInventoryRepository;
};

/**
 * 商品と在庫を入れたメモリ上の依存。時計と注文 ID を作る関数は、渡さなければ本物 (今の時刻と OrderId.generate)。
 * 境界は、1 つずつ流すメモリ上の実装。
 */
export async function memoryDependencies(
  catalog: readonly CatalogEntry[],
  options: { now?: () => Date; generateOrderId?: () => OrderId } = {},
): Promise<MemoryDependencies> {
  const products = new MemoryProductRepository();
  const inventories = new MemoryInventoryRepository();
  for (const { product, quantity } of catalog) {
    await products.save(product);
    await inventories.save(Inventory.of(product.productId, quantity));
  }
  return {
    orders: new MemoryOrderRepository(),
    products,
    inventories,
    transaction: new SerialTransactionBoundary(),
    now: options.now ?? (() => new Date()),
    generateOrderId: options.generateOrderId ?? OrderId.generate,
  };
}
