/*
 * ID のブランド型。どれも実行時はただの文字列で、型の検査の上でだけ、ほかの ID や素の文字列を、その ID を受ける所に渡せない。
 * 印の付いた値は、ID ごとの of でしか作らない (as で印を付けるのは of の中だけにする)。
 */

/** 印のプロパティの名前。宣言だけで実行時の値を持たないので、型の除去で消える。 */
declare const brand: unique symbol;

type Brand<T, B extends string> = T & { readonly [brand]: B };

/** 注文 ID (用語集の注文 ID)。 */
export type OrderId = Brand<string, 'OrderId'>;

export const OrderId = {
  /** 文字列に注文 ID の印を付ける。注文 ID の形は注文の集約を実装するときに決めるので、中身は確かめない。 */
  of(value: string): OrderId {
    return value as OrderId;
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
