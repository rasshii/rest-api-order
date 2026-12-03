/*
 * リポジトリのメモリ上の実装。アプリを止めると中身は消える。
 * 集約はどれも作った後に自分を書き換えない (在庫の引き当ては新しい在庫を返す) ので、受け取ったインスタンスをそのまま持つ。
 */
import type { InventoryRepository, OrderRepository, ProductRepository } from '../application/repositories.ts';
import type { OrderId, ProductId } from '../domain/ids.ts';
import type { Inventory } from '../domain/inventory.ts';
import type { Order } from '../domain/order.ts';
import type { Product } from '../domain/product.ts';

export class MemoryOrderRepository implements OrderRepository {
  readonly #orders = new Map<OrderId, Order>();

  async save(order: Order): Promise<void> {
    this.#orders.set(order.orderId, order);
  }

  async findById(orderId: OrderId): Promise<Order | undefined> {
    return this.#orders.get(orderId);
  }
}

export class MemoryProductRepository implements ProductRepository {
  readonly #products = new Map<ProductId, Product>();

  /** interface に無いメソッド。1 周目は商品を登録する操作が無いので、前提の商品を入れる関数とテストだけが使う。 */
  async save(product: Product): Promise<void> {
    this.#products.set(product.productId, product);
  }

  async findById(productId: ProductId): Promise<Product | undefined> {
    return this.#products.get(productId);
  }
}

export class MemoryInventoryRepository implements InventoryRepository {
  readonly #inventories = new Map<ProductId, Inventory>();

  async findByProductId(productId: ProductId): Promise<Inventory | undefined> {
    return this.#inventories.get(productId);
  }

  async save(inventory: Inventory): Promise<void> {
    this.#inventories.set(inventory.productId, inventory);
  }
}
