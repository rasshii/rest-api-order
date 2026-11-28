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

  equals(other: Amount): boolean {
    return this.#value === other.#value;
  }
}
