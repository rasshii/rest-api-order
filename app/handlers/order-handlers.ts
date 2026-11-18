/*
 * 注文 API のハンドラのクラス。fastify-openapi-glue が、仕様の operationId と同じ名前のメソッドを、
 * このクラスのインスタンスを this にして呼ぶ。
 * いまは仕様の例の注文を返す仮のハンドラで、リクエストの中身を使わず、状態を持たない。
 */
import type { RouteHandlers } from '../generated/fastify.gen.ts';
import type { Order } from '../generated/types.gen.ts';

/**
 * operationId ごとのリクエストと応答の型。hey-api が仕様から作った RouteHandlers から引く。
 * implements はメソッドの引数に型を与えないので、引数にこの型を書く。
 */
type Request<K extends keyof RouteHandlers> = Parameters<RouteHandlers[K]>[0];
type Reply<K extends keyof RouteHandlers> = Parameters<RouteHandlers[K]>[1];

export class OrderHandlers implements RouteHandlers {
  readonly #order: Order;

  constructor(order: Order) {
    this.#order = order;
  }

  async placeOrder(_request: Request<'placeOrder'>, reply: Reply<'placeOrder'>) {
    // code の後に header を呼ぶと、send の引数の型がステータスコードごとの型から外れるので、header を先に呼ぶ
    return reply.header('Location', `/orders/${this.#order.orderId}`).code(201).send(this.#order);
  }

  async getOrder(_request: Request<'getOrder'>, reply: Reply<'getOrder'>) {
    return reply.code(200).send(this.#order);
  }
}
