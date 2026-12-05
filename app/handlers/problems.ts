/*
 * 誤りの応答の本文 (問題の詳細、RFC 9457) を作る部品。型・ステータスコード・題と detail の文は、
 * docs/api-design/problems.md の問題の型の表と examples/problems/ の例を写す (test/failures.test.ts が表と例に照らす)。
 */

/** 問題の詳細の本文。拡張メンバー (errors・productIds・trackingId) は型ごとに決まる。 */
export type ProblemBody = {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly detail?: string;
  readonly [member: string]: unknown;
};

/** 自前の問題の型。problems.md の問題の型の表の行を写す。メンバーの並びは例 (type・title・status) にそろえる。 */
export const problemTypes = {
  invalidRequest: { type: '/problems/invalid-request', title: 'Invalid request', status: 400 },
  unknownProduct: { type: '/problems/unknown-product', title: 'Unknown product', status: 400 },
  insufficientInventory: { type: '/problems/insufficient-inventory', title: 'Insufficient inventory', status: 400 },
  orderNotFound: { type: '/problems/order-not-found', title: 'Order not found', status: 404 },
  internalError: { type: '/problems/internal-error', title: 'Unexpected error', status: 500 },
} as const;

/** about:blank の題。RFC 9110 のステータスコードの名前にする (problems.md の決まり)。 */
export const statusNames = {
  400: 'Bad Request',
  404: 'Not Found',
  405: 'Method Not Allowed',
  406: 'Not Acceptable',
  408: 'Request Timeout',
  413: 'Content Too Large',
  415: 'Unsupported Media Type',
  431: 'Request Header Fields Too Large',
  501: 'Not Implemented',
} as const;

export type BlankStatus = keyof typeof statusNames;

/**
 * 問題の詳細を持つ誤り。ハンドラと hook が投げ、誤りの処理 (app/http-errors.ts) が本文とヘッダを書き出す。
 * 問題の詳細を書き出す処理を app/http-errors.ts に集めるため、ハンドラは reply に誤りの本文を send しない。
 */
export class ProblemError extends Error {
  readonly problem: ProblemBody;
  readonly headers: Readonly<Record<string, string>>;

  constructor(problem: ProblemBody, headers: Record<string, string> = {}) {
    super(problem.title);
    this.name = 'ProblemError';
    this.problem = problem;
    this.headers = headers;
  }
}

/** 汎用の失敗の本文。detail は付けない (題より詳しく言えることが無いため)。 */
export function aboutBlank(status: BlankStatus): ProblemBody {
  return { type: 'about:blank', title: statusNames[status], status };
}

/** 本文の形か値の誤り。errors には最初に見つけた誤り 1 つだけを入れる。 */
export function invalidRequest(error: BodyError): ProblemBody {
  return { ...problemTypes.invalidRequest, detail: 'The request body has an error.', errors: [error] };
}

function products(count: number): string {
  return count === 1 ? '1 product in the order' : `${count} products in the order`;
}

/** 登録されていない商品がある。productIds は注文明細の順で、同じ商品 ID を 2 度入れない (サービスが集めた順のまま)。 */
export function unknownProduct(productIds: readonly string[]): ProblemBody {
  const verb = productIds.length === 1 ? 'is' : 'are';
  return { ...problemTypes.unknownProduct, detail: `${products(productIds.length)} ${verb} not registered.`, productIds: [...productIds] };
}

/** 在庫が数量より少ない商品がある。在庫の数は返さない。 */
export function insufficientInventory(productIds: readonly string[]): ProblemBody {
  const verb = productIds.length === 1 ? 'does' : 'do';
  return { ...problemTypes.insufficientInventory, detail: `${products(productIds.length)} ${verb} not have enough inventory.`, productIds: [...productIds] };
}

export function orderNotFound(): ProblemBody {
  return { ...problemTypes.orderNotFound };
}

/** サーバーの予期しない誤り。例外の文は載せず、同じ追跡 ID をログに残す。 */
export function internalError(trackingId: string): ProblemBody {
  return { ...problemTypes.internalError, detail: 'Include the trackingId when you contact us.', trackingId };
}

/** invalid-request の errors の要素。pointer は本文の中の誤りの位置 (JSON Pointer、先頭に # を付けない)。 */
export type BodyError = { readonly pointer: string; readonly detail: string };

/** Ajv の誤り (Fastify の validation の要素) のうち、pointer と detail を作るのに使うもの。 */
export type SchemaError = { readonly instancePath: string; readonly keyword: string; readonly params: Record<string, unknown> };

/** JSON Pointer の 1 つの段 (RFC 6901 の 3 節)。~ と / を逃がす。 */
function token(key: string): string {
  return key.replaceAll('~', '~0').replaceAll('/', '~1');
}

/**
 * 注文するの本文の項目ごとの detail。キーは、誤りの位置の配列の添字を * にしたもの。
 * 文の数値は仕様のリクエストのスキーマの制約を写す (test/failures.test.ts が、スキーマのどの位置にも文があり、制約の値が文にあることを確かめる)。
 */
export const fieldDetails: Readonly<Record<string, string>> = {
  '': 'Must be an object.',
  '/contactEmail': 'Must be an email address of up to 254 characters.',
  '/lines': 'Must have 1 to 100 lines.',
  '/lines/*': 'Must be an object.',
  '/lines/*/productId': 'Must be a non-empty string.',
  '/lines/*/quantity': 'Must be an integer of 1 or more.',
};

/** 数量が仕様の上限を超えたときの文。上限を超えた数量は 1 以上の整数なので、fieldDetails の数量の文は当たらない。 */
export const quantityMaximumDetail = 'Must be 9007199254740991 or less.';

/** 本文が JSON として読めない (壊れた JSON・本文なし・本文の長さの食い違い、Fastify が JSON として読まない __proto__ などのキー) ときの文。 */
export const unreadableBodyDetail = 'Must be valid JSON without __proto__ or constructor.prototype keys.';

/** 同じ商品の注文明細が 2 つ以上あるときの文。10 章の練習問題の解答例と同じ文にする。 */
export const duplicateProductDetail = 'Must not repeat a product of another line.';

/**
 * 仕様の検証の最初の誤りを、errors の要素にする。
 * 欠けたキーと知らないキーは、Ajv が親の位置を返すので、キーの位置まで下げる (無いキーは、あるはずの位置を指す決まり)。
 */
export function schemaBodyError(error: SchemaError): BodyError {
  if (error.keyword === 'required') return { pointer: `${error.instancePath}/${token(String(error.params.missingProperty))}`, detail: 'Is required.' };
  if (error.keyword === 'additionalProperties') {
    return { pointer: `${error.instancePath}/${token(String(error.params.additionalProperty))}`, detail: 'Is not allowed.' };
  }
  const field = error.instancePath.replace(/\/\d+(?=\/|$)/g, '/*');
  if (field === '/lines/*/quantity' && error.keyword === 'maximum') return { pointer: error.instancePath, detail: quantityMaximumDetail };
  const detail = fieldDetails[field];
  if (detail === undefined) throw new Error(`本文の項目 ${field} の detail の文が無い`);
  return { pointer: error.instancePath, detail };
}
