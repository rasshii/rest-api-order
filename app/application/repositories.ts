/*
 * 集約の保存と取り出しを受け持つリポジトリの interface。アプリケーションサービスはこの interface だけを使い、
 * 実装 (メモリ上の実装と、後の部で足す DB の実装) は組み立ての場所が渡す。
 * どのメソッドも Promise を返す。メモリ上の実装は待たずに済むが、DB の実装と同じ形で差し替えられるようにするため。
 * 探して見つからないときは undefined を返し、例外にしない (見つからないことをどの失敗として扱うかは、呼ぶ側が決める)。
 */
import type { Inventory } from '../domain/inventory.ts';
import type { OrderId, ProductId } from '../domain/ids.ts';
import type { Order } from '../domain/order.ts';
import type { Product } from '../domain/product.ts';

export interface OrderRepository {
  save(order: Order): Promise<void>;
  findById(orderId: OrderId): Promise<Order | undefined>;
}

/** 1 周目は商品を登録する操作が API に無いので、探すだけを持つ。 */
export interface ProductRepository {
  findById(productId: ProductId): Promise<Product | undefined>;
}

/** 在庫は商品 ID で見分ける (docs/model/domain-model.md)。 */
export interface InventoryRepository {
  findByProductId(productId: ProductId): Promise<Inventory | undefined>;
  save(inventory: Inventory): Promise<void>;
}
