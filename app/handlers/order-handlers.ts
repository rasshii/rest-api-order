/*
 * 注文 API のハンドラのクラス。fastify-openapi-glue が、仕様の operationId と同じ名前のメソッドを、
 * このクラスのインスタンスを this にして呼ぶ。リクエストをアプリケーションサービスの入力に変えて呼び、結果を応答にする。
 */
import type { OrderService, PlaceOrderFailure } from '../application/order-service.ts';
import { OrderId } from '../domain/ids.ts';
import type { RouteHandlers } from '../generated/fastify.gen.ts';
import { toOrderRepresentation, toPlaceOrderCommand } from './order-representation.ts';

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
      throw new StatusCodeError(404, 'Order not found');
    }
    return reply.code(200).send(toOrderRepresentation(result.value));
  }
}

/**
 * ステータスコードを持つ誤り。Fastify は statusCode を応答のステータスコードにし、本文は既定の形 ({ statusCode, error, message }) で返す。
 * 失敗の種類 (docs/api-design/problems.md の問題の型) は、まだ message の文でしか伝えない。問題の詳細の形には写していない。
 */
class StatusCodeError extends Error {
  readonly statusCode: 400 | 404;

  constructor(statusCode: 400 | 404, message: string) {
    super(message);
    this.name = 'StatusCodeError';
    this.statusCode = statusCode;
  }
}

/** 注文するの失敗を、失敗の一覧 (docs/api-design/problems.md) のステータスコードと問題の型の題の誤りにする。 */
function placeOrderError(failure: PlaceOrderFailure): StatusCodeError {
  switch (failure.kind) {
    case 'duplicateProduct':
      return new StatusCodeError(400, 'Invalid request');
    case 'unknownProduct':
      return new StatusCodeError(400, 'Unknown product');
    case 'insufficientInventory':
      return new StatusCodeError(400, 'Insufficient inventory');
    default: {
      // 失敗の種類を足して case を書き忘れると、ここが型の誤りになる。
      const unhandled: never = failure;
      throw new Error(`知らない失敗の種類: ${JSON.stringify(unhandled)}`);
    }
  }
}
