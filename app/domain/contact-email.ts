/**
 * 仕様の format: email の確かめ (ajv-formats 3.0.1 の full の email) と同じ正規表現。
 * ajv-formats は、この正規表現を README に書いた口で出していないので、import せずに写して持つ。
 * 仕様の確かめと判定がそろうことは、test/value-objects.test.ts が試した形のアドレスを両方に当てて確かめる (試していない形のずれは見ない)。
 */
const emailPattern =
  /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i;

/**
 * 連絡先メールアドレス (用語集の連絡先メールアドレス)。254 文字までで、メールアドレスの形をしている。
 */
export class ContactEmail {
  readonly #value: string;

  private constructor(value: string) {
    this.#value = value;
  }

  /**
   * 決まりに合わないアドレスなら RangeError を投げる。
   * 誤りの文にアドレスを入れない (例外はログに残るので、購入者のアドレスをログに書かない)。
   */
  static of(value: string): ContactEmail {
    if (value.length > 254 || !emailPattern.test(value)) {
      throw new RangeError(`連絡先メールアドレスは 254 文字までのメールアドレスの形にする (${value.length} 文字)`);
    }
    return new ContactEmail(value);
  }

  get value(): string {
    return this.#value;
  }

  equals(other: ContactEmail): boolean {
    return this.#value === other.#value;
  }
}
