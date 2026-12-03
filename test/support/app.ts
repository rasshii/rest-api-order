/*
 * テストが使う注文 API のアプリ。応答を仕様のスキーマで確かめる plugin (@fastify/response-validation) を足して作る。
 * plugin はテストでだけ使う (devDependencies)。応答の検証は応答のたびに時間がかかり、アプリの起動の入口 (server.ts) では足さない。
 */
import responseValidation from '@fastify/response-validation';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../app/app.ts';
import type { OrderServiceDependencies } from '../../app/application/order-service.ts';
import { createValidator } from '../../app/validation.ts';

/**
 * 応答の検証を足したアプリを作る。plugin は、ルートを登録するときに応答のスキーマを持つルート (仕様の操作のルート) に hook を付け、
 * そのルートで send に渡した本文 (オブジェクト) を、ステータスコードと Content-Type から引いた応答のスキーマで確かめ、合わなければ 500 にする。
 * 見ないもの: Fastify が誤りを投げられて作る応答 (検証の 400 や 415、ハンドラが投げたステータスコードを持つ誤り。誤りの処理が自分で JSON にする)、
 * ルートの無い応答 (一覧に無いパスの 404)、仕様に無いステータスコードの応答 (responseStatusCodeValidation を渡していないため)。
 * plugin には、リクエストの検証と同じ関数で作った検証器を渡す。plugin の既定の検証器は draft-07 の Ajv で format を持たず (この仕様の date-time で起動しない)、
 * 応答の本文に既定値を入れ、知らないキーを取り除く設定も持つため。
 * @param options.beforeRoutes 応答の検証の plugin の後、ルートを登録する前に呼ぶ関数。
 */
export function buildTestApp(
  specification: Record<string, unknown>,
  dependencies: OrderServiceDependencies,
  options: { beforeRoutes?: (app: FastifyInstance) => Promise<void> } = {},
): Promise<FastifyInstance> {
  return buildApp(specification, dependencies, {
    beforeRoutes: async (app) => {
      await app.register(responseValidation, { ajv: createValidator() });
      await options.beforeRoutes?.(app);
    },
  });
}
