import type { Quantity } from './quantity.ts';

/**
 * 金額 (用語集の金額)。円の整数で表したお金の額で、価格・単価・合計・消費税額は、どれも金額で表す。
 * 0 以上で、2 の 53 乗より小さい (2 の 53 乗以上の整数は、number では隣の整数と区別できないことがある)。
 */
export class Amount {
  readonly #value: number;

  private constructor(value: number) {
    this.#value = value;
  }

  /** 決まりに合わない値なら RangeError を投げる。 */
  static of(value: number): Amount {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(`金額は 0 以上の円の整数にする: ${value}`);
    }
    return new Amount(value);
  }

  get value(): number {
    return this.#value;
  }

  /**
   * 足した金額。和が 2 の 53 乗以上なら RangeError を投げる。
   * 2 つの安全な整数の和は、2 の 53 乗より小さければ number で正確に求まり、2 の 53 乗以上なら丸めても 2 の 53 乗以上なので、of が断る。
   */
  plus(other: Amount): Amount {
    return Amount.of(this.#value + other.#value);
  }

  /** 数量を掛けた金額。積が 2 の 53 乗以上なら RangeError を投げる (理由は plus と同じ)。 */
  times(quantity: Quantity): Amount {
    return Amount.of(this.#value * quantity.value);
  }

  equals(other: Amount): boolean {
    return this.#value === other.#value;
  }
}
