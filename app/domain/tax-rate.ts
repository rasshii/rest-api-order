/**
 * 税率 (用語集の税率)。百分率の整数で、標準税率の 10 と軽減税率の 8 だけを持つ。
 */
export class TaxRate {
  readonly #value: 8 | 10;

  private constructor(value: 8 | 10) {
    this.#value = value;
  }

  /** 8 と 10 のほかの値なら RangeError を投げる。 */
  static of(value: number): TaxRate {
    if (value !== 8 && value !== 10) {
      throw new RangeError(`税率は 8 か 10 にする: ${value}`);
    }
    return new TaxRate(value);
  }

  get value(): 8 | 10 {
    return this.#value;
  }

  equals(other: TaxRate): boolean {
    return this.#value === other.#value;
  }
}
