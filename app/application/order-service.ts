import type { ContactEmail } from '../domain/contact-email.ts';
import type { OrderId, ProductId } from '../domain/ids.ts';
import type { Inventory } from '../domain/inventory.ts';
import { OrderLine } from '../domain/order-line.ts';
import { Order } from '../domain/order.ts';
import type { Quantity } from '../domain/quantity.ts';
import { err, ok, type Result } from '../domain/result.ts';
import type { InventoryRepository, OrderRepository, ProductRepository } from './repositories.ts';
import type { TransactionBoundary } from './transaction-boundary.ts';

/** 注文するの入力。仕様の確かめを通ったリクエストを、値オブジェクトにしたもの。 */
export type PlaceOrderCommand = {
  readonly contactEmail: ContactEmail;
  readonly lines: readonly { readonly productId: ProductId; readonly quantity: Quantity }[];
};

/** 同じ商品の注文明細が 2 つ以上ある (注文するの 2a)。lineIndex は、前の注文明細と商品が重なった最初の注文明細の位置。 */
export type DuplicateProductFailure = { readonly kind: 'duplicateProduct'; readonly lineIndex: number };

/** 登録されていない商品がある (注文するの 3a)。当たった商品をすべて、同じ商品 ID を 2 度入れずに持つ。 */
export type UnknownProductFailure = { readonly kind: 'unknownProduct'; readonly productIds: readonly ProductId[] };

/** 在庫が数量より少ない商品がある (注文するの 4a)。当たった商品をすべて、同じ商品 ID を 2 度入れずに持つ。在庫の数は持たない。 */
export type InsufficientInventoryFailure = { readonly kind: 'insufficientInventory'; readonly productIds: readonly ProductId[] };

export type PlaceOrderFailure = DuplicateProductFailure | UnknownProductFailure | InsufficientInventoryFailure;

/** その注文 ID の注文が無い (注文を確かめるの 2a)。 */
export type OrderNotFoundFailure = { readonly kind: 'orderNotFound' };

export type OrderServiceDependencies = {
  readonly orders: OrderRepository;
  readonly products: ProductRepository;
  readonly inventories: InventoryRepository;
  readonly transaction: TransactionBoundary;
  /** 今の時刻を返す。注文日時に使う。 */
  readonly now: () => Date;
  /** 新しい注文 ID を作る。 */
  readonly generateOrderId: () => OrderId;
};

/**
 * 注文 API のアプリケーションサービス。ユースケース (docs/requirements/use-cases.md) の手順を、集約とリポジトリを使って進める。
 * 時計と注文 ID を作る関数も外から受けるので、テストは注文日時と注文 ID を決めて渡せる。
 * ユースケースの別の流れの失敗は Result で返し、決まりに合わない値とデータの食い違いは例外で投げる。
 */
export class OrderService {
  readonly #dependencies: OrderServiceDependencies;

  constructor(dependencies: OrderServiceDependencies) {
    this.#dependencies = dependencies;
  }

  /**
   * 注文する。確かめる順は、本文の形 (重なり)・商品・在庫で、最初に当たった失敗だけを返す (docs/api-design/problems.md)。
   * 重なりは商品を探す前に確かめる。注文 (Order.place) も重なりを断るが、単価が要るので商品を探した後にしか呼べず、
   * 重なりと登録されていない商品が両方ある注文で、先に登録されていない商品を返してしまうため。
   */
  async placeOrder(command: PlaceOrderCommand): Promise<Result<Order, PlaceOrderFailure>> {
    const duplicate = firstDuplicateLine(command.lines);
    if (duplicate !== undefined) {
      return err({ kind: 'duplicateProduct', lineIndex: duplicate });
    }
    return this.#dependencies.transaction.run(() => this.#place(command));
  }

  /** 注文を確かめる。 */
  async getOrder(orderId: OrderId): Promise<Result<Order, OrderNotFoundFailure>> {
    const order = await this.#dependencies.orders.findById(orderId);
    return order === undefined ? err({ kind: 'orderNotFound' }) : ok(order);
  }

  /**
   * 境界の中で進める注文するの手順 3〜6。在庫を読んでから保存するまでに別の注文するが挟まると、同じ在庫から 2 度引き当てるため、
   * 境界が 1 つの単位で流す。注文日時もこの中で読み、待っていた間でなく受け付けた時刻にする。
   */
  async #place(command: PlaceOrderCommand): Promise<Result<Order, PlaceOrderFailure>> {
    const { orders, products, inventories, now, generateOrderId } = this.#dependencies;

    const lines: OrderLine[] = [];
    const unknown: ProductId[] = [];
    for (const line of command.lines) {
      const product = await products.findById(line.productId);
      if (product === undefined) {
        unknown.push(line.productId);
      } else {
        lines.push(OrderLine.of(line.productId, line.quantity, product.price, product.taxRate));
      }
    }
    if (unknown.length > 0) {
      return err({ kind: 'unknownProduct', productIds: unknown });
    }

    // 引き当ては在庫を書き換えずに、引き当てた後の在庫を返す。すべて成り立ったときだけ保存し、1 つでも足りなければどの在庫も変えない。
    const allocated: Inventory[] = [];
    const insufficient: ProductId[] = [];
    for (const line of lines) {
      const inventory = await inventories.findByProductId(line.productId);
      if (inventory === undefined) {
        throw new Error(`登録された商品に在庫が無い: ${line.productId}`);
      }
      const result = inventory.allocate(line.quantity);
      if (result.ok) {
        allocated.push(result.value);
      } else {
        insufficient.push(result.error.productId);
      }
    }
    if (insufficient.length > 0) {
      return err({ kind: 'insufficientInventory', productIds: insufficient });
    }

    const order = Order.place(generateOrderId(), now(), command.contactEmail, lines);
    // 合計と消費税額を保存の前に求める。金額で表せない (2 の 53 乗以上の) 注文で RangeError を投げるとき、保存した後にしないため。
    order.total();
    order.taxAmount();
    for (const inventory of allocated) {
      await inventories.save(inventory);
    }
    await orders.save(order);
    return ok(order);
  }
}

/** 前の注文明細と商品が重なった最初の注文明細の位置。重なりが無ければ undefined。 */
function firstDuplicateLine(lines: PlaceOrderCommand['lines']): number | undefined {
  const seen = new Set<ProductId>();
  for (const [index, line] of lines.entries()) {
    if (seen.has(line.productId)) {
      return index;
    }
    seen.add(line.productId);
  }
  return undefined;
}
