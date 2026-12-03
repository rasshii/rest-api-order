/*
 * 仕様の型 (hey-api が仕様から作った、JSON の形を表す型) と、ドメインのクラスの変換。
 * ハンドラのクラスのインスタンスのメソッド (# の付かないもの) にすると、prototype のメソッドの名前と operationId がそろうことを見るテストに数えられるので、モジュールの関数にする。
 */
import type { PlaceOrderCommand } from '../application/order-service.ts';
import { ContactEmail } from '../domain/contact-email.ts';
import { ProductId } from '../domain/ids.ts';
import type { Order } from '../domain/order.ts';
import { Quantity } from '../domain/quantity.ts';
import type { Order as OrderRepresentation, PlaceOrderRequest } from '../generated/types.gen.ts';

/**
 * 注文するのリクエストの本文を、アプリケーションサービスの入力にする。
 * 仕様の確かめを通った本文を受ける前提で、値オブジェクトの of が投げる RangeError は、確かめ漏れとして 500 になる。
 */
export function toPlaceOrderCommand(body: PlaceOrderRequest): PlaceOrderCommand {
  return {
    contactEmail: ContactEmail.of(body.contactEmail),
    lines: body.lines.map((line) => ({ productId: ProductId.of(line.productId), quantity: Quantity.of(line.quantity) })),
  };
}

/**
 * 注文を、注文の表現 (docs/api-design/representation.md) にする。値オブジェクトは value で読んで渡す
 * (値オブジェクトのまま渡すと、整数の欄は直列化で 500 になり、文字列の欄は "[object Object]" になる)。
 */
export function toOrderRepresentation(order: Order): OrderRepresentation {
  return {
    orderId: order.orderId,
    status: order.status,
    placedAt: order.placedAt.toISOString(),
    contactEmail: order.contactEmail.value,
    lines: order.lines.map((line) => ({
      productId: line.productId,
      quantity: line.quantity.value,
      unitPrice: line.unitPrice.value,
      taxRate: line.taxRate.value,
    })),
    total: order.total().value,
    taxAmount: order.taxAmount().value,
  };
}
