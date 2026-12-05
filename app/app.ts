/*
 * 注文 API のアプリを作る。listen はしない。起動は server.ts が、テストは inject で呼ぶ。
 * 依存を組み立てる場所で、アプリケーションサービスに依存を渡し、ハンドラのクラスにサービスを渡す。
 */
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import openapiGlue from 'fastify-openapi-glue';
import { OrderService, type OrderServiceDependencies } from './application/order-service.ts';
import { OrderHandlers } from './handlers/order-handlers.ts';
import { problemHandling } from './http-errors.ts';
import { createValidator, rejectUnsupportedMediaType } from './validation.ts';

/**
 * アプリを作り、仕様の操作ごとのルートを登録する。
 * リクエストは、Fastify の既定の検証器 (draft-07 の Ajv で、知らないキーを取り除き、型を変える) でなく、createValidator の検証器で確かめる。
 * 失敗は、誤りの応答の決まりの問題の詳細に写す (http-errors.ts)。
 * @param specification 束ねた仕様 (内部の $ref だけを持つ 1 つの文書) を読んだもの。glue は外のファイルの $ref を解かない。
 * @param dependencies アプリケーションサービスに渡すリポジトリ・境界・時計・注文 ID を作る関数。
 * @param options.beforeRoutes ルートを登録する前に呼ぶ関数。テストが応答の検証の plugin を登録する
 *   (その plugin はルートを登録するときに応答のスキーマを読むので、ルートより前に登録する)。
 * @param options.logStream ログ (pino の JSON 1 行) の出し先。渡さなければログなし。level は error で、予期しない誤り (500) だけが残る
 *   (要求ごとのログは info、fastify-openapi-glue が応答のメディアタイプについて出す警告は warn なので、残らない)。
 */
export async function buildApp(
  specification: Record<string, unknown>,
  dependencies: OrderServiceDependencies,
  options: { beforeRoutes?: (app: FastifyInstance) => Promise<void>; logStream?: { write(message: string): void } } = {},
): Promise<FastifyInstance> {
  const problems = problemHandling();
  const app = Fastify({
    logger: options.logStream === undefined ? false : { level: 'error', stream: options.logStream },
    ...problems.serverOptions,
  });
  const validator = createValidator();
  app.setValidatorCompiler(({ schema }) => validator.compile(schema));
  problems.register(app);
  app.addHook('preParsing', rejectUnsupportedMediaType);
  await options.beforeRoutes?.(app);
  await app.register(openapiGlue, { specification, serviceHandlers: new OrderHandlers(new OrderService(dependencies)) });
  return app;
}
