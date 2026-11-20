/*
 * 仕様のスキーマで確かめるための部品。検証器と、本文のスキーマに無いメディアタイプを断る hook。
 */
import { Ajv2020 } from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
import type { FastifyRequest } from 'fastify';

/**
 * 仕様のスキーマ (JSON Schema 2020-12) を確かめる検証器を作る。アプリのリクエストの検証と、テストの応答の検証 (test/support/app.ts) の両方が使うので、設定を変えると両方が変わる。
 * removeAdditional・coerceTypes・useDefaults を渡さないので、知らないキーを取り除かず、型を変えず、既定値を入れない。
 * allErrors を渡さないので、最初に見つけた誤りで止まる。strict なので、スキーマの知らないキーワードはコンパイルの時点で誤りになる。
 * format (email・date-time など) は ajv-formats が確かめる。Ajv は format の実装を持たず、strict では知らない format を誤りにする。
 */
export function createValidator(): Ajv2020 {
  const validator = new Ajv2020({ strict: true });
  formats.default(validator);
  return validator;
}

/** 415 で返す誤り。Fastify は statusCode を応答のステータスコードに、headers を応答のヘッダに使う。 */
class UnsupportedMediaTypeError extends Error {
  readonly statusCode = 415;
  readonly headers: Record<string, string>;

  constructor(accepted: string[]) {
    super('Unsupported Media Type');
    this.name = 'UnsupportedMediaTypeError';
    this.headers = { accept: accepted.join(', ') };
  }
}

/**
 * preParsing の hook。本文のスキーマを持つルートで、リクエストのメディアタイプがスキーマの content に無ければ 415 で断る。
 * Fastify は本文のスキーマを Content-Type の type と subtype (小文字にしたもの) で content から選び、当たらなければ本文を検証しない。
 * そのため、text/plain の本文や、Content-Type も本文も無い POST は、ここで止めないと検証を通らずにハンドラへ届く。
 * 比べるのは Fastify が選ぶのと同じ request.mediaType なので、大文字小文字とパラメータの違いでは断らない。本文を読む前に断る。
 * content は glue が仕様の requestBody から作るもので、schema を持つメディアタイプだけが入る。requestBody の required は見ない
 * (この仕様の本文はどれも required。本文を省いてよい操作を足すときは、本文の無いリクエストを断らないよう直す)。
 */
export async function rejectUnsupportedMediaType(request: FastifyRequest): Promise<void> {
  const body = request.routeOptions.schema?.body;
  const content = typeof body === 'object' && body !== null && 'content' in body ? body.content : undefined;
  if (typeof content !== 'object' || content === null) return;
  const mediaType = request.mediaType;
  if (mediaType !== undefined && Object.hasOwn(content, mediaType)) return;
  throw new UnsupportedMediaTypeError(Object.keys(content));
}
