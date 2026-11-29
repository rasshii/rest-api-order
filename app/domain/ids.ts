import { randomUUIDv7 } from 'node:crypto';

/*
 * ID のブランド型。どれも実行時はただの文字列で、型の検査の上でだけ、ほかの ID や素の文字列を、その ID を受ける所に渡せない。
 * 印の付いた値は、ID ごとの of (注文 ID は、新しい ID を作る generate も) でしか作らない (as で印を付けるのはその中だけにする)。
 */

/** 印のプロパティの名前。宣言だけで実行時の値を持たないので、型の除去で消える。 */
declare const brand: unique symbol;

type Brand<T, B extends string> = T & { readonly [brand]: B };

/** 注文 ID (用語集の注文 ID)。 */
export type OrderId = Brand<string, 'OrderId'>;

export const OrderId = {
  /**
   * 文字列に注文 ID の印を付ける。中身は確かめない。仕様も注文 ID の形を見ず、パスで届く形の合わない注文 ID は、
   * 例外でなく、その注文 ID の注文が無いものとして扱う決まり (docs/api-design/problems.md) のため。
   */
  of(value: string): OrderId {
    return value as OrderId;
  },

  /**
   * 新しい注文 ID を作る。表現の決まりの形 (ハイフンで区切った小文字の UUIDv7) で、時刻より後ろの欄は乱数。
   * 時刻は randomUUIDv7 が自分で読むので、注文日時とは別に読む。
   */
  generate(): OrderId {
    return randomUUIDv7() as OrderId;
  },
};

/** 商品 ID (用語集の商品 ID)。 */
export type ProductId = Brand<string, 'ProductId'>;

export const ProductId = {
  /** 空の文字列なら RangeError を投げる (空の文字列では商品を見分けられない)。 */
  of(value: string): ProductId {
    if (value.length === 0) {
      throw new RangeError('商品 ID は空にしない');
    }
    return value as ProductId;
  },
};
