import { Amount } from './amount.ts';
import type { ContactEmail } from './contact-email.ts';
import type { OrderId, ProductId } from './ids.ts';
import type { OrderLine } from './order-line.ts';
import type { TaxRate } from './tax-rate.ts';

/** 注文の状態 (用語集の状態)。1 周目は受付だけ。 */
export type OrderStatus = 'PENDING';

/**
 * 注文 (用語集の注文)。注文の集約の集約ルートで、注文明細を持つ。
 * 不変条件 (docs/model/domain-model.md の集約の表) は作るときに確かめ、破れていれば RangeError を投げる。仕様の確かめを通った後に
 * 破れた値が来るのは確かめ漏れかコードの誤りで、業務の失敗 (在庫が足りない・登録されていない商品。Result で返す) ではないため。
 */
export class Order {
  readonly #orderId: OrderId;
  readonly #status: OrderStatus;
  /** Date は setTime で書き換えられるので、ミリ秒の数で持ち、読むたびに新しい Date を作る。 */
  readonly #placedAt: number;
  readonly #contactEmail: ContactEmail;
  readonly #lines: readonly OrderLine[];

  private constructor(
    orderId: OrderId,
    status: OrderStatus,
    placedAt: number,
    contactEmail: ContactEmail,
    lines: readonly OrderLine[],
  ) {
    this.#orderId = orderId;
    this.#status = status;
    this.#placedAt = placedAt;
    this.#contactEmail = contactEmail;
    this.#lines = lines;
  }

  /**
   * 注文する。受付の状態の注文を作る。注文 ID と注文日時は、呼ぶ側が作って渡す。
   * 注文明細の上限 (100) は業務の決まりでないので、ここでは確かめない。
   * 誤りの文に連絡先メールアドレスを入れない (例外はログに残るので、購入者のアドレスをログに書かない)。
   */
  static place(orderId: OrderId, placedAt: Date, contactEmail: ContactEmail, lines: readonly OrderLine[]): Order {
    const time = placedAt.getTime();
    if (Number.isNaN(time)) {
      throw new RangeError('注文日時は日時にする (Invalid Date)');
    }
    if (lines.length === 0) {
      throw new RangeError('注文明細は 1 つ以上にする');
    }
    const productIds = new Set<ProductId>();
    for (const line of lines) {
      if (line.quantity.value < 1) {
        throw new RangeError(`注文明細の数量は 1 以上にする: ${line.productId}`);
      }
      if (productIds.has(line.productId)) {
        throw new RangeError(`同じ商品の注文明細は 1 つまでにする: ${line.productId}`);
      }
      productIds.add(line.productId);
    }
    // 渡された配列を後で書き換えられても注文が変わらないよう、写してから凍らせる。
    return new Order(orderId, 'PENDING', time, contactEmail, Object.freeze([...lines]));
  }

  get orderId(): OrderId {
    return this.#orderId;
  }

  get status(): OrderStatus {
    return this.#status;
  }

  get placedAt(): Date {
    return new Date(this.#placedAt);
  }

  get contactEmail(): ContactEmail {
    return this.#contactEmail;
  }

  /** 凍らせた配列なので、受け取った側が要素を足したり消したりすると TypeError になる。 */
  get lines(): readonly OrderLine[] {
    return this.#lines;
  }

  /** 合計 (用語集の合計)。注文明細ごとの単価と数量の積の和。 */
  total(): Amount {
    return this.#lines.reduce((sum, line) => sum.plus(line.unitPrice.times(line.quantity)), Amount.of(0));
  }

  /** 消費税額 (用語集の消費税額)。税率ごとの合計から割り戻した額の和で、1 円未満の切り捨ては税率ごとに 1 回。 */
  taxAmount(): Amount {
    const byRate = new Map<number, { taxRate: TaxRate; total: Amount }>();
    for (const line of this.#lines) {
      const lineTotal = line.unitPrice.times(line.quantity);
      const current = byRate.get(line.taxRate.value);
      byRate.set(line.taxRate.value, { taxRate: line.taxRate, total: current ? current.total.plus(lineTotal) : lineTotal });
    }
    let sum = Amount.of(0);
    for (const { taxRate, total } of byRate.values()) {
      sum = sum.plus(includedTax(total, taxRate));
    }
    return sum;
  }
}

/**
 * 税率ごとの合計に含まれる消費税額。合計 × 税率は、合計が 2 の 53 乗より小さくても 2 の 53 乗を超えることがあり、number で求めると
 * 掛け算・割り算・引き算のどこかで丸められて、例外なしに誤った額になることがある。BigInt で掛けて割る (BigInt の割り算は 0 の向きに切り捨てる)。
 */
function includedTax(total: Amount, taxRate: TaxRate): Amount {
  return Amount.of(Number((BigInt(total.value) * BigInt(taxRate.value)) / BigInt(100 + taxRate.value)));
}
