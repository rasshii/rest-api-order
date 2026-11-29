import type { ProductId } from './ids.ts';
import { Quantity } from './quantity.ts';
import { err, ok, type Result } from './result.ts';

/** 引き当てを断った理由。失敗の種類が増えたときに、分ける側が kind で網羅を確かめられるよう、種類を表す kind を持たせる。 */
export type InsufficientInventory = { readonly kind: 'insufficientInventory'; readonly productId: ProductId };

/**
 * 在庫 (用語集の在庫)。商品ごとに 1 つあり、自分の ID を持たず、商品 ID で見分ける。
 * 引き当ては自分の数量を書き換えず、引き当てた後の在庫を作って返す。注文するは複数の在庫に引き当て、
 * 1 つでも足りなければどの在庫も変えない決まり (docs/requirements/use-cases.md の 4a) なので、
 * 書き換える形だと、先に引き当てた在庫が減ったまま残る。作って返す形なら、すべての引き当てが ok のときだけ返った在庫を保存すればよい。
 */
export class Inventory {
  readonly #productId: ProductId;
  readonly #quantity: Quantity;

  private constructor(productId: ProductId, quantity: Quantity) {
    this.#productId = productId;
    this.#quantity = quantity;
  }

  static of(productId: ProductId, quantity: Quantity): Inventory {
    return new Inventory(productId, quantity);
  }

  get productId(): ProductId {
    return this.#productId;
  }

  get quantity(): Quantity {
    return this.#quantity;
  }

  allocate(quantity: Quantity): Result<Inventory, InsufficientInventory> {
    if (quantity.value > this.#quantity.value) {
      return err({ kind: 'insufficientInventory', productId: this.#productId });
    }
    return ok(new Inventory(this.#productId, Quantity.of(this.#quantity.value - quantity.value)));
  }
}
