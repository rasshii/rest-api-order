/*
 * 値オブジェクト・ID・Result・集約の、型の検査 (tsc) でだけ確かめる書き方。名前が .test.ts でないので、Vitest は走らせない。
 * @ts-expect-error は、次の行が型の誤りになることを確かめる。誤りが出なくなると、tsc はその @ts-expect-error を誤り (TS2578) にするので、
 * ID の印、値オブジェクトと集約の private のコンストラクタと読み取りだけの値、# のフィールド (getter をやめて公開の value に替えたとき)、
 * 在庫不足の kind の型を崩すと npm run typecheck が落ちる。# のフィールドを TypeScript の private のフィールドに
 * 替えたときは、このファイルの行は誤りのまま残るので、test/value-objects.test.ts・order.test.ts・inventory.test.ts が、
 * インスタンスが列挙できる自分のプロパティを持たないことを実行時に確かめる。
 */
import { Amount } from '../app/domain/amount.ts';
import { ContactEmail } from '../app/domain/contact-email.ts';
import { OrderId, ProductId } from '../app/domain/ids.ts';
import { type InsufficientInventory, Inventory } from '../app/domain/inventory.ts';
import { Order } from '../app/domain/order.ts';
import { OrderLine } from '../app/domain/order-line.ts';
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

// @ts-expect-error 数量を金額の変数に入れられない (金額は # のフィールドと、数量に無い plus と times を持つ)
const amount: Amount = quantity;
// @ts-expect-error 逆の向きも同じ (金額を数量の変数に入れられない)
const quantityFromAmount: Quantity = Amount.of(1);
// @ts-expect-error クラスの外で作ったオブジェクトは、# のフィールドを持たないので値オブジェクトの型に入らない
const fakeQuantity: Quantity = { value: 1, equals: () => true };
// @ts-expect-error 同じ (plus と times も持たせ、型に入らない理由を # のフィールドだけにする)
const fakeAmount: Amount = { value: 1, equals: () => true, plus: () => Amount.of(1), times: () => Amount.of(1) };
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

const productId = ProductId.of('p-1');
const unitPrice = Amount.of(1080);
const line = OrderLine.of(productId, quantity, unitPrice, taxRate);
// @ts-expect-error 注文明細の数量と単価を入れ替えると渡せない (数量と金額は別の型)
OrderLine.of(productId, unitPrice, quantity, taxRate);
// @ts-expect-error 商品 ID の代わりに注文 ID は渡せない
OrderLine.of(OrderId.of('o-1'), quantity, unitPrice, taxRate);
// @ts-expect-error 注文明細・注文・在庫も、外から new で作れない
new OrderLine(productId, quantity, unitPrice, taxRate);
// @ts-expect-error 同じ
new Order(OrderId.of('o-1'), 'PENDING', 0, contactEmail, [line]);
// @ts-expect-error 同じ
new Inventory(productId, quantity);

const order = Order.place(OrderId.of('o-1'), new Date(), contactEmail, [line]);
// @ts-expect-error place に、注文 ID の代わりに商品 ID は渡せない
Order.place(productId, new Date(), contactEmail, [line]);
// @ts-expect-error 注文の値は読み取りだけ
order.placedAt = new Date();
// @ts-expect-error 読んだ注文明細の並びは、型の上でも変えられない (実行時の守りは order.test.ts)
order.lines.push(line);
// @ts-expect-error 在庫の数量も読み取りだけ (引き当ては新しい在庫を返す)
Inventory.of(productId, quantity).quantity = Quantity.of(0);

/** 在庫不足を分ける形。kind を never の変数に入れるので、失敗の種類を足して case を書き忘れると、ここが型の誤りになる。 */
function describeFailure(failure: InsufficientInventory): string {
  switch (failure.kind) {
    case 'insufficientInventory':
      return `insufficient: ${failure.productId}`;
    default: {
      const unreachable: never = failure.kind;
      return unreachable;
    }
  }
}

/** 失敗の種類を 1 つ足した型。分ける側が case を書き足さないと、never の行が型の誤りになることを確かめる。 */
type WithUnknownProduct = InsufficientInventory | { readonly kind: 'unknownProduct'; readonly productId: ProductId };

function describeWithoutNewCase(failure: WithUnknownProduct): string {
  switch (failure.kind) {
    case 'insufficientInventory':
      return `insufficient: ${failure.productId}`;
    default: {
      // @ts-expect-error unknownProduct の case が無いので、kind が never に絞られない
      const unreachable: never = failure.kind;
      return unreachable;
    }
  }
}
