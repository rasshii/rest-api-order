/*
 * 注文 API のアプリを作る。listen はしない。起動は server.ts が、テストは inject で呼ぶ。
 */
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import openapiGlue from 'fastify-openapi-glue';
import type { Order } from './generated/types.gen.ts';
import { OrderHandlers } from './handlers/order-handlers.ts';

/**
 * アプリを作り、仕様の操作ごとのルートを登録する。
 * @param specification 束ねた仕様 (内部の $ref だけを持つ 1 つの文書) を読んだもの。
 *   openapi/ に分けたままの仕様は渡せない。例も外のファイルの $ref のままなので exampleOrder で落ち、glue も外のファイルの $ref を解かない。
 */
export async function buildApp(specification: Record<string, unknown>): Promise<FastifyInstance> {
  const app = Fastify();
  await app.register(openapiGlue, { specification, serviceHandlers: new OrderHandlers(exampleOrder(specification)) });
  return app;
}

/**
 * 仕様の名前付きの例 order (注文の表現の例) の値。仮のハンドラが返す。
 * 形は確かめない。応答は仕様のスキーマで直列化されるので、必須のキーが欠けた例を返すと、その応答が 500 になる。
 */
function exampleOrder(specification: Record<string, unknown>): Order {
  const components = specification.components as { examples?: Record<string, { value?: unknown }> } | undefined;
  const value = components?.examples?.order?.value;
  if (typeof value !== 'object' || value === null) {
    throw new Error('仕様に、名前付きの例 order の値が無い (openapi/ に分けたままの仕様を渡していないか。npm run bundle で束ねたものを渡す)');
  }
  return value as Order;
}
