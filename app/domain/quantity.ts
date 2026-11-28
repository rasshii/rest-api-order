/**
 * 数量 (用語集の数量)。注文明細では頼む商品の個数、在庫では注文に引き当てられる個数を表す。
 * 0 以上の整数で、2 の 53 乗より小さい (2 の 53 乗以上の整数は、number では隣の整数と区別できないことがある)。
 * 注文明細の数量が 1 以上であることは、注文の不変条件 (docs/model/domain-model.md) で、このクラスは確かめない。
 */
export class Quantity {
  readonly #value: number;

  private constructor(value: number) {
    this.#value = value;
  }

  /** 決まりに合わない値なら RangeError を投げる。 */
  static of(value: number): Quantity {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(`数量は 0 以上の整数にする: ${value}`);
    }
    return new Quantity(value);
  }

  get value(): number {
    return this.#value;
  }

  equals(other: Quantity): boolean {
    return this.#value === other.#value;
  }
}
