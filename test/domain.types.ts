/*
 * 値オブジェクト・ID・Result の、型の検査 (tsc) でだけ確かめる書き方。名前が .test.ts でないので、Vitest は走らせない。
 * @ts-expect-error は、次の行が型の誤りになることを確かめる。誤りが出なくなると、tsc はその @ts-expect-error を誤り (TS2578) にするので、
 * ID の印、値オブジェクトの private のコンストラクタと読み取りだけの value、# のフィールド (getter をやめて公開の value に替えたとき) を崩すと
 * npm run typecheck が落ちる。# のフィールドを TypeScript の private のフィールドに替えたときは、このファイルの行は誤りのまま残るので、
 * test/value-objects.test.ts が、インスタンスが列挙できる自分のプロパティを持たないことを実行時に確かめる。
 */
import { Amount } from '../app/domain/amount.ts';
import { ContactEmail } from '../app/domain/contact-email.ts';
import { OrderId, ProductId } from '../app/domain/ids.ts';
import { Quantity } from '../app/domain/quantity.ts';
import type { Result } from '../app/domain/result.ts';
import { TaxRate } from '../app/domain/tax-rate.ts';

/** 型だけを宣言した関数。このファイルは実行しないので、中身は要らない。 */
declare function findOrder(orderId: OrderId): void;
declare function findProduct(productId: ProductId): void;

findOrder(OrderId.of('o-1'));
findProduct(ProductId.of('p-1'));
// @ts-expect-error 商品 ID は、注文 ID を受ける引数に渡せない
findOrder(ProductId.of('p-1'));
// @ts-expect-error 素の文字列も渡せない (印を付けるのは OrderId.of だけ)
findOrder('o-1');
// @ts-expect-error 注文 ID は、商品 ID を受ける引数に渡せない
findProduct(OrderId.of('o-1'));
// @ts-expect-error 素の文字列も渡せない (印を付けるのは ProductId.of だけ)
findProduct('p-1');

// @ts-expect-error コンストラクタは private なので、外から new で作れない
new Quantity(1);
// @ts-expect-error 同じ
new Amount(1);
// @ts-expect-error 同じ
new TaxRate(8);
// @ts-expect-error 同じ
new ContactEmail('taro@example.com');

const quantity = Quantity.of(1);
const taxRate = TaxRate.of(8);
const contactEmail = ContactEmail.of('taro@example.com');
// @ts-expect-error value は読み取りだけ
quantity.value = 2;
// @ts-expect-error 同じ
Amount.of(1).value = 2;
// @ts-expect-error 同じ
taxRate.value = 10;
// @ts-expect-error 同じ
contactEmail.value = 'jiro@example.com';

// @ts-expect-error # のフィールドを持つクラスは、同じ形の別のクラスと混ざらない (数量を金額の変数に入れられない)
const amount: Amount = quantity;
// @ts-expect-error 逆の向きも同じ (金額を数量の変数に入れられない)
const quantityFromAmount: Quantity = Amount.of(1);
// @ts-expect-error クラスの外で作ったオブジェクトは、# のフィールドを持たないので値オブジェクトの型に入らない
const fakeQuantity: Quantity = { value: 1, equals: () => true };
// @ts-expect-error 同じ
const fakeAmount: Amount = { value: 1, equals: () => true };
// @ts-expect-error 同じ
const fakeTaxRate: TaxRate = { value: 8, equals: () => true };
// @ts-expect-error 同じ
const fakeContactEmail: ContactEmail = { value: 'taro@example.com', equals: () => true };

declare const result: Result<number, string>;
// @ts-expect-error ok を確かめるまで value を読めない
result.value;
// @ts-expect-error ok を確かめるまで error も読めない
result.error;
if (result.ok) {
  const value: number = result.value;
} else {
  const error: string = result.error;
}
