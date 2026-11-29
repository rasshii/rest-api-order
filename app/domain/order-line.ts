import type { Amount } from './amount.ts';
import type { ProductId } from './ids.ts';
import type { Quantity } from './quantity.ts';
import type { TaxRate } from './tax-rate.ts';

/**
 * 注文明細 (用語集の注文明細)。どの商品を、いくつ、いくらで、どの税率で買うかを持つ値オブジェクト。
 * 単価と税率は、注文した時点の商品の価格と税率を写したもので、後で商品が変わっても変わらない。
 * 数量が 1 以上であることは注文の不変条件なので、このクラスは確かめない (注文が確かめる)。
 */
export class OrderLine {
  readonly #productId: ProductId;
  readonly #quantity: Quantity;
  readonly #unitPrice: Amount;
  readonly #taxRate: TaxRate;

  private constructor(productId: ProductId, quantity: Quantity, unitPrice: Amount, taxRate: TaxRate) {
    this.#productId = productId;
    this.#quantity = quantity;
    this.#unitPrice = unitPrice;
    this.#taxRate = taxRate;
  }

  /** 引数はどれも別の型なので、順を取り違えると型の検査が止める。 */
  static of(productId: ProductId, quantity: Quantity, unitPrice: Amount, taxRate: TaxRate): OrderLine {
    return new OrderLine(productId, quantity, unitPrice, taxRate);
  }

  get productId(): ProductId {
    return this.#productId;
  }

  get quantity(): Quantity {
    return this.#quantity;
  }

  get unitPrice(): Amount {
    return this.#unitPrice;
  }

  get taxRate(): TaxRate {
    return this.#taxRate;
  }

  equals(other: OrderLine): boolean {
    return (
      this.#productId === other.#productId &&
      this.#quantity.equals(other.#quantity) &&
      this.#unitPrice.equals(other.#unitPrice) &&
      this.#taxRate.equals(other.#taxRate)
    );
  }
}
