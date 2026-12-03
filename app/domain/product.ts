import type { Amount } from './amount.ts';
import type { ProductId } from './ids.ts';
import type { TaxRate } from './tax-rate.ts';

/**
 * 商品 (用語集の商品)。商品 ID で見分けるエンティティで、価格と税率を持つ。
 * 不変条件 (価格は 0 以上の円の整数、税率は 8% か 10%) は、金額と税率の値オブジェクトが作るときに確かめる。
 * 1 周目は商品を変える操作が無いので、読むだけのメソッドを持つ。
 */
export class Product {
  readonly #productId: ProductId;
  readonly #name: string;
  readonly #price: Amount;
  readonly #taxRate: TaxRate;

  private constructor(productId: ProductId, name: string, price: Amount, taxRate: TaxRate) {
    this.#productId = productId;
    this.#name = name;
    this.#price = price;
    this.#taxRate = taxRate;
  }

  static of(productId: ProductId, name: string, price: Amount, taxRate: TaxRate): Product {
    return new Product(productId, name, price, taxRate);
  }

  get productId(): ProductId {
    return this.#productId;
  }

  get name(): string {
    return this.#name;
  }

  get price(): Amount {
    return this.#price;
  }

  get taxRate(): TaxRate {
    return this.#taxRate;
  }
}
