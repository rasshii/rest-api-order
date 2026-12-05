/*
 * 注文 API のハンドラのクラス。fastify-openapi-glue が、仕様の operationId と同じ名前のメソッドを、
 * このクラスのインスタンスを this にして呼ぶ。リクエストをアプリケーションサービスの入力に変えて呼び、結果を応答にする。
 */
import type { OrderService, PlaceOrderFailure } from '../application/order-service.ts';
import { OrderId } from '../domain/ids.ts';
import type { RouteHandlers } from '../generated/fastify.gen.ts';
import { toOrderRepresentation, toPlaceOrderCommand } from './order-representation.ts';
import { duplicateProductDetail, insufficientInventory, invalidRequest, orderNotFound, ProblemError, unknownProduct } from './problems.ts';

/**
 * operationId ごとのリクエストと応答の型。hey-api が仕様から作った RouteHandlers から引く。
 * implements はメソッドの引数に型を与えないので、引数にこの型を書く。
 */
type Request<K extends keyof RouteHandlers> = Parameters<RouteHandlers[K]>[0];
type Reply<K extends keyof RouteHandlers> = Parameters<RouteHandlers[K]>[1];

export class OrderHandlers implements RouteHandlers {
  readonly #service: OrderService;

  constructor(service: OrderService) {
    this.#service = service;
  }

  async placeOrder(request: Request<'placeOrder'>, reply: Reply<'placeOrder'>) {
    const result = await this.#service.placeOrder(toPlaceOrderCommand(request.body));
    if (!result.ok) {
      throw placeOrderError(result.error);
    }
    const order = toOrderRepresentation(result.value);
    // code の後に header を呼ぶと、send の引数の型がステータスコードごとの型から外れるので、header を先に呼ぶ
    return reply.header('Location', `/orders/${order.orderId}`).code(201).send(order);
  }

  async getOrder(request: Request<'getOrder'>, reply: Reply<'getOrder'>) {
    const result = await this.#service.getOrder(OrderId.of(request.params.orderId));
    if (!result.ok) {
      throw new ProblemError(orderNotFound());
    }
    return reply.code(200).send(toOrderRepresentation(result.value));
  }
}

/** 注文するの失敗を、失敗の一覧 (docs/api-design/problems.md) の問題の詳細を持つ誤りにする。 */
function placeOrderError(failure: PlaceOrderFailure): ProblemError {
  switch (failure.kind) {
    case 'duplicateProduct':
      return new ProblemError(invalidRequest({ pointer: `/lines/${failure.lineIndex}/productId`, detail: duplicateProductDetail }));
    case 'unknownProduct':
      return new ProblemError(unknownProduct(failure.productIds));
    case 'insufficientInventory':
      return new ProblemError(insufficientInventory(failure.productIds));
    default: {
      // 失敗の種類を足して case を書き忘れると、ここが型の誤りになる。
      const unhandled: never = failure;
      throw new Error(`知らない失敗の種類: ${JSON.stringify(unhandled)}`);
    }
  }
}
