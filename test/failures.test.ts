/*
 * 失敗を問題の詳細に写す処理 (app/http-errors.ts・app/handlers/problems.ts) を、inject と実際の HTTP で確かめる。
 * 母集合は誤りの応答の決まり (docs/api-design/problems.md) の失敗の一覧で、行ごとに失敗を起こす要求を 1 つ持つ (時間切れの行は、要求の代わりに Node.js が渡す誤り)。
 * 応答の検証を足したテストのアプリ (support/app.ts) を使うので、ルートのある応答は仕様のスキーマとステータスコードでも確かめる。
 * ルートの無い応答 (404・405、frameworkErrors とパーサの段) は plugin が見ないので、問題の詳細の部品 (Problem) と問題の型の表で確かめる。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { connect } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import { afterEach, expect, it } from 'vitest';
import type { InventoryRepository } from '../app/application/repositories.ts';
import { OrderId } from '../app/domain/ids.ts';
import {
  aboutBlank,
  duplicateProductDetail,
  fieldDetails,
  insufficientInventory,
  internalError,
  invalidRequest,
  orderNotFound,
  ProblemError,
  problemTypes,
  quantityMaximumDetail,
  statusNames,
  unknownProduct,
  unreadableBodyDetail,
} from '../app/handlers/problems.ts';
import { problemHandling } from '../app/http-errors.ts';
import { acceptancePreconditions } from '../app/infrastructure/catalog.ts';
import { buildTestApp } from './support/app.ts';
import { memoryDependencies } from './support/dependencies.ts';
import { captureLog } from './support/log.ts';
import { rows } from './support/markdown.ts';
import { componentSchema, componentsValidator, isRecord, loadSpec, specOperations } from './support/openapi.ts';

function read(path: string): string {
  return readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), 'utf8');
}

const loaded = loadSpec();
if (!isRecord(loaded)) throw new Error('束ねた仕様が、キーと値の組の文書でない');
const spec: Record<string, unknown> = loaded;
const problemSchema = componentsValidator(spec).byName('Problem');
const [apple, container] = acceptancePreconditions.map((entry) => entry.product.productId);
const unregistered = '01a0f4c2-d1a0-7c33-b874-5ebf20314c56';
const anotherUnregistered = '01a0f4c2-d1a0-7c33-b874-5ebf20314c57';
const orderId = '01a194b4-978e-7c3a-9f21-6d4b8e2a1c05';
const missingOrderId = '01a194b4-978e-7c3a-9f21-000000000000';
const contactEmail = 'taro.test@example.com';
const goodOrder = { contactEmail, lines: [{ productId: apple, quantity: 2 }, { productId: container, quantity: 1 }] };

/** 表の形の崩れと、仕様の操作を拾えなかったもの。1 つ目のテストで落とす (崩れた行が黙って母集合から抜けないように)。 */
const shapeProblems: string[] = [];
const typeRows = rows(
  read('docs/api-design/problems.md'),
  '| 型 | ステータスコード | 題 | 使う場面 | 拡張メンバー | 例 |',
  /^\| `([^`]+)` \| (\d{3}) \| `([^`]+)` \| [^|]+ \| [^|]+ \| `([a-z-]+\.json)` \|$/,
  (m) => ({ type: m[1], status: Number(m[2]), title: m[3], example: m[4] }),
  shapeProblems,
);
const failureRows = rows(
  read('docs/api-design/problems.md'),
  '| 操作 | 失敗 | ユースケース | 問題の型 | ステータスコード |',
  /^\| [^|]+ \| ([^|]+) \| [^|]+ \| `([^`]+)` \| (\d{3}) \|$/,
  (m) => ({ failure: m[1].trim(), type: m[2], status: Number(m[3]) }),
  shapeProblems,
);
const operations = specOperations(spec, shapeProblems);

const apps: FastifyInstance[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

/** 前提の商品と在庫のテストのアプリ。注文 ID は例の注文 ID に決める (注文を 1 つだけ受け付けるテストで使う)。 */
async function appWith(options: { failInventory?: boolean; logStream?: ReturnType<typeof captureLog>['stream'] } = {}) {
  const dependencies = await memoryDependencies(acceptancePreconditions, { generateOrderId: () => OrderId.of(orderId) });
  const inventories: InventoryRepository = options.failInventory
    ? {
        findByProductId: async () => {
          throw new Error('secret: connection to db-01 refused');
        },
        save: (inventory) => dependencies.inventories.save(inventory),
      }
    : dependencies.inventories;
  const app = await buildTestApp(spec, { ...dependencies, inventories }, { logStream: options.logStream });
  apps.push(app);
  return { app, dependencies };
}

/**
 * 応答が問題の詳細であることを確かめて、本文を返す。Content-Type は charset の無い application/problem+json で、
 * 本文は Problem の部品に合い、type・status・title の組が問題の型の表の行にある。HEAD の応答は本文を持たないので、ヘッダだけを見る。
 */
function problemOf(response: Pick<LightMyRequestResponse, 'statusCode' | 'headers' | 'body'>, method = 'GET'): Record<string, unknown> {
  expect(response.headers['content-type']).toBe('application/problem+json');
  if (method === 'HEAD') {
    expect(response.body).toBe('');
    return {};
  }
  const body = JSON.parse(response.body) as Record<string, unknown>;
  expect(problemSchema(body), JSON.stringify(problemSchema.errors)).toBe(true);
  expect(body.status).toBe(response.statusCode);
  expect(typeRows.some((row) => row.type === body.type && row.status === body.status && row.title === body.title), JSON.stringify(body)).toBe(true);
  return body;
}

/** 実際の HTTP で、生の要求を送り、応答のステータス行・ヘッダ・本文を返す。 */
function send(port: number, raw: string): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () => socket.write(raw));
    let data = '';
    socket.setTimeout(3000, () => socket.destroy(new Error('応答が届かない')));
    socket.on('data', (chunk) => (data += String(chunk)));
    socket.on('error', reject);
    socket.on('close', () => resolve(parseResponse(data)));
  });
}

type RawResponse = { statusLine: string; headers: Record<string, string>; body: string };

function parseResponse(data: string): RawResponse {
  const [head = '', body = ''] = data.split('\r\n\r\n');
  const [statusLine = '', ...lines] = head.split('\r\n');
  const headers = Object.fromEntries(lines.map((line) => [line.slice(0, line.indexOf(':')).toLowerCase(), line.slice(line.indexOf(':') + 1).trim()]));
  return { statusLine, headers, body };
}

async function listening(app: FastifyInstance): Promise<number> {
  await app.listen({ port: 0, host: '127.0.0.1' });
  return (app.server.address() as AddressInfo).port;
}

/** 失敗の一覧の行ごとの、失敗を起こす inject の要求 (パーサの段の 3 行は実際の HTTP の it、時間切れの行は Node.js が渡す誤りの it が受け持つ)。 */
const injectedFailures: { failure: string; request: InjectOptions; failInventory?: boolean }[] = [
  { failure: '注文明細が無いか 100 を超える、同じ商品の注文明細が 2 つ以上ある、数量が 1 より小さい、連絡先メールアドレスが無いか形が正しくないか 254 文字を超える', request: { method: 'POST', url: '/orders', payload: { lines: goodOrder.lines } } },
  { failure: '本文が JSON として読めない、表現の決まりのキーの表で「入れる」としていないキーがある、値が `null` か型が合わない', request: { method: 'POST', url: '/orders', headers: { 'content-type': 'application/json' }, payload: '{"lines":' } },
  { failure: '登録されていない商品がある', request: { method: 'POST', url: '/orders', payload: { contactEmail, lines: [{ productId: unregistered, quantity: 1 }] } } },
  { failure: '在庫が数量より少ない商品がある', request: { method: 'POST', url: '/orders', payload: { contactEmail, lines: [{ productId: container, quantity: 4 }] } } },
  { failure: '本文が、サーバーの受け付ける大きさを超える', request: { method: 'POST', url: '/orders', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ pad: 'x'.repeat(1024 * 1024) }) } },
  { failure: '本文のメディアタイプが `application/json` でないか、`Content-Type` が無い', request: { method: 'POST', url: '/orders', headers: { 'content-type': 'text/plain' }, payload: 'x' } },
  { failure: 'その注文 ID の注文が無い', request: { method: 'GET', url: `/orders/${missingOrderId}` } },
  { failure: '`Accept` が `application/json` を受け入れない', request: { method: 'GET', url: `/orders/${missingOrderId}`, headers: { accept: 'application/xml' } } },
  { failure: 'サーバーの予期しない誤り', request: { method: 'POST', url: '/orders', payload: goodOrder }, failInventory: true },
  { failure: 'エンドポイントの一覧に無いパス', request: { method: 'GET', url: '/nowhere' } },
  { failure: 'パスは一覧にあるが、そのパスで受け付けないメソッド', request: { method: 'DELETE', url: `/orders/${orderId}` } },
];
/** 失敗の一覧の行のうち、HTTP のパーサの段で起きるもの。実際の HTTP の生の要求で起こす。 */
const parserFailures: { failure: string; raw: string }[] = [
  { failure: '要求行かヘッダが、HTTP の要求として読めない', raw: 'GET /orders HTTP/9\r\n\r\n' },
  { failure: '要求行とヘッダが大きすぎる', raw: `GET /orders/${orderId} HTTP/1.1\r\nHost: x\r\nX-Pad: ${'a'.repeat(20000)}\r\n\r\n` },
  { failure: 'サーバーが知らないメソッド', raw: 'FOO /orders HTTP/1.1\r\nHost: x\r\n\r\n' },
];
/**
 * 失敗の一覧の行のうち、実際の HTTP で起こすと Node.js の headersTimeout (既定 60 秒) を待つもの。要求の代わりに、
 * Node.js が clientErrorHandler に渡す誤りの code を持ち、ソケットに書く処理を偽のソケットで呼んで確かめる
 * (Fastify の既定の処理も、この code を 408 にする)。
 */
const timeoutFailure = { failure: '要求行とヘッダを、決まった時間のうちに送り終えない', code: 'ERR_HTTP_REQUEST_TIMEOUT' };

it('失敗の一覧のどの行にも、失敗を起こす要求 (時間切れの行は Node.js が渡す誤り) がちょうど 1 つあり、表と仕様の操作を形の崩れなく読める', () => {
  expect(shapeProblems).toEqual([]);
  const covered = [...injectedFailures, ...parserFailures, timeoutFailure].map((entry) => entry.failure).sort();
  expect(covered).toEqual(failureRows.map((row) => row.failure).sort());
});

/** パーサの段の応答が、失敗の一覧の行の問題の詳細を Date 付きで返し、接続を閉じると伝えることを確かめる。 */
function expectParserProblem(response: RawResponse, failure: string): void {
  const row = failureRows.find((candidate) => candidate.failure === failure);
  expect(response.statusLine, failure).toBe(`HTTP/1.1 ${row?.status} ${statusNames[row?.status as keyof typeof statusNames]}`);
  expect(response.headers.connection, failure).toBe('close');
  expect(Number.isNaN(Date.parse(response.headers.date ?? '')), failure).toBe(false);
  expect(problemOf({ statusCode: row?.status ?? 0, headers: response.headers, body: response.body }).type, failure).toBe(row?.type);
}

it('ヘッダを決まった時間のうちに送り終えない要求は、パーサの段と同じく、一覧の問題の詳細を Date 付きでソケットに書き、接続を閉じる', () => {
  let written = '';
  let destroyed = false;
  const socket = {
    destroyed: false,
    writable: true,
    write: (chunk: string) => {
      written += chunk;
      return true;
    },
    destroy: () => {
      destroyed = true;
    },
  };
  const error = Object.assign(new Error('Request timeout'), { code: timeoutFailure.code, bytesParsed: 0, rawPacket: { type: 'Buffer', data: [] } });
  problemHandling().serverOptions.clientErrorHandler(error, socket as unknown as Socket);
  expectParserProblem(parseResponse(written), timeoutFailure.failure);
  expect(destroyed).toBe(true);
});

it('失敗の一覧の行のうち inject で起こせる行ごとに、一覧の問題の型とステータスコードの問題の詳細を返す', async () => {
  for (const { failure, request, failInventory } of injectedFailures) {
    const row = failureRows.find((candidate) => candidate.failure === failure);
    const { app } = await appWith({ failInventory });
    const response = await app.inject(request);
    expect(response.statusCode, failure).toBe(row?.status);
    expect(problemOf(response).type, failure).toBe(row?.type);
  }
});

it('HTTP のパーサの段の失敗は、実際の HTTP で、一覧の問題の型とステータスコードの問題の詳細を Date 付きで返し、接続を閉じる', async () => {
  const { app } = await appWith();
  const port = await listening(app);
  for (const { failure, raw } of parserFailures) expectParserProblem(await send(port, raw), failure);
});

it('本文の作り方は、問題の型の表の型・ステータスコード・題と、examples/problems/ の例の本文と同じ', () => {
  const builders: Record<string, (example: Record<string, unknown>) => unknown> = {
    'invalid-request.json': (example) => invalidRequest((example.errors as { pointer: string; detail: string }[])[0]),
    'unknown-product.json': (example) => unknownProduct(example.productIds as string[]),
    'insufficient-inventory.json': (example) => insufficientInventory(example.productIds as string[]),
    'order-not-found.json': () => orderNotFound(),
    'internal-error.json': (example) => internalError(String(example.trackingId)),
  };
  const files = readdirSync(fileURLToPath(new URL('../examples/problems/', import.meta.url))).filter((name) => name.endsWith('.json'));
  expect(files.sort()).toEqual(typeRows.map((row) => row.example).sort());
  for (const row of typeRows) {
    const example = JSON.parse(read(`examples/problems/${row.example}`)) as Record<string, unknown>;
    const build = builders[row.example] ?? (() => aboutBlank(row.status as keyof typeof statusNames));
    expect(build(example), row.example).toEqual(example);
  }
  const custom = Object.values(problemTypes).map((type) => `${type.type} ${type.status} ${type.title}`);
  expect(custom.sort()).toEqual(typeRows.filter((row) => row.type !== 'about:blank').map((row) => `${row.type} ${row.status} ${row.title}`).sort());
  const blank = Object.entries(statusNames).map(([status, title]) => `${status} ${title}`);
  expect(blank.sort()).toEqual(typeRows.filter((row) => row.type === 'about:blank').map((row) => `${row.status} ${row.title}`).sort());
});

it('登録されていない商品と在庫が足りない商品の detail は、商品の数で単数と複数を変える', () => {
  expect(unknownProduct([apple, container]).detail).toBe('2 products in the order are not registered.');
  expect(insufficientInventory([apple, container]).detail).toBe('2 products in the order do not have enough inventory.');
});

/** 仕様のスキーマの、位置 (配列の要素は *) ごとの制約。項目ごとの detail の文の表と照らす。 */
function schemaFields(schema: unknown, at = ''): Map<string, Record<string, unknown>> {
  const fields = new Map<string, Record<string, unknown>>();
  if (!isRecord(schema)) return fields;
  const resolved = typeof schema.$ref === 'string' ? componentSchema(spec, schema.$ref.split('/').pop() ?? '') : schema;
  fields.set(at, resolved);
  if (isRecord(resolved.properties)) {
    for (const [key, child] of Object.entries(resolved.properties)) for (const [path, value] of schemaFields(child, `${at}/${key}`)) fields.set(path, value);
  }
  if (isRecord(resolved.items)) for (const [path, value] of schemaFields(resolved.items, `${at}/*`)) fields.set(path, value);
  return fields;
}

it('本文の項目ごとの detail の文は、注文するのリクエストのスキーマのどの位置にもあり、その位置の制約の値を書いている', () => {
  const fields = schemaFields(componentSchema(spec, 'PlaceOrderRequest'));
  expect([...fields.keys()].sort()).toEqual(Object.keys(fieldDetails).sort());
  // 文の中の数を語として取り出して比べる (部分の文字列で探すと、100 の中の 1 や、9007199254740991 の中の 99 に当たる)
  const numbers = (text: string | undefined) => text?.match(/\d+/g) ?? [];
  for (const [path, schema] of fields) {
    for (const keyword of ['minLength', 'maxLength', 'minItems', 'maxItems', 'minimum']) {
      if (typeof schema[keyword] === 'number' && !(keyword === 'minLength' && schema[keyword] === 1)) {
        expect(numbers(fieldDetails[path]), `${path} の ${keyword}`).toContain(String(schema[keyword]));
      }
    }
  }
  expect(numbers(quantityMaximumDetail)).toContain(String(fields.get('/lines/*/quantity')?.maximum));
});

it.each([
  ['欠けたキーは、あるはずの位置', { lines: goodOrder.lines }, { pointer: '/contactEmail', detail: 'Is required.' }],
  ['知らないキーは、そのキーの位置', { ...goodOrder, coupon: 'x' }, { pointer: '/coupon', detail: 'Is not allowed.' }],
  ['キーの ~ と / は ~0 と ~1 に逃がす', { ...goodOrder, 'a/b~c': 1 }, { pointer: '/a~1b~0c', detail: 'Is not allowed.' }],
  ['注文明細の中の知らないキー', { ...goodOrder, lines: [{ productId: apple, quantity: 1, note: 'x' }] }, { pointer: '/lines/0/note', detail: 'Is not allowed.' }],
  ['注文明細が 101', { contactEmail, lines: Array.from({ length: 101 }, (_, i) => ({ productId: `p-${i}`, quantity: 1 })) }, { pointer: '/lines', detail: fieldDetails['/lines'] }],
  ['数量 0', { contactEmail, lines: [{ productId: apple, quantity: 0 }] }, { pointer: '/lines/0/quantity', detail: fieldDetails['/lines/*/quantity'] }],
  ['数量が上限を超える', `{"contactEmail":"${contactEmail}","lines":[{"productId":"${apple}","quantity":9007199254740992}]}`, { pointer: '/lines/0/quantity', detail: quantityMaximumDetail }],
  ['最上位が配列', [], { pointer: '', detail: fieldDetails[''] }],
  ['商品 ID が空', { contactEmail, lines: [{ productId: '', quantity: 1 }] }, { pointer: '/lines/0/productId', detail: fieldDetails['/lines/*/productId'] }],
  ['連絡先メールアドレスの形', { ...goodOrder, contactEmail: 'taro' }, { pointer: '/contactEmail', detail: fieldDetails['/contactEmail'] }],
])('本文の誤り (%s) は、errors に pointer と detail を 1 つだけ返す', async (_label, body, error) => {
  const { app } = await appWith();
  const response = await app.inject({ method: 'POST', url: '/orders', headers: { 'content-type': 'application/json' }, payload: typeof body === 'string' ? body : JSON.stringify(body) });
  expect(response.statusCode).toBe(400);
  expect(problemOf(response).errors).toEqual([error]);
});

it.each([
  ['りんご・りんご・りんご', [apple, apple, apple], '/lines/1/productId'],
  ['りんご・保存容器・りんご', [apple, container, apple], '/lines/2/productId'],
  ['りんご・保存容器・保存容器・りんご', [apple, container, container, apple], '/lines/2/productId'],
  ['りんご・りんご・保存容器', [apple, apple, container], '/lines/1/productId'],
])('同じ商品の注文明細 (%s) は、前の注文明細と商品が重なった最初の注文明細の productId を指す', async (_label, productIds, pointer) => {
  const { app } = await appWith();
  const response = await app.inject({ method: 'POST', url: '/orders', payload: { contactEmail, lines: productIds.map((productId) => ({ productId, quantity: 1 })) } });
  expect(response.statusCode).toBe(400);
  expect(problemOf(response).errors).toEqual([{ pointer, detail: duplicateProductDetail }]);
});

it('登録されていない商品と在庫が足りない商品の productIds は、注文明細の順', async () => {
  const { app } = await appWith();
  const unknown = await app.inject({
    method: 'POST',
    url: '/orders',
    payload: { contactEmail, lines: [{ productId: anotherUnregistered, quantity: 1 }, { productId: apple, quantity: 1 }, { productId: unregistered, quantity: 1 }] },
  });
  expect(problemOf(unknown).productIds).toEqual([anotherUnregistered, unregistered]);
  const short = await app.inject({ method: 'POST', url: '/orders', payload: { contactEmail, lines: [{ productId: container, quantity: 4 }, { productId: apple, quantity: 11 }] } });
  expect(problemOf(short).productIds).toEqual([container, apple]);
});

it.each([
  ['一覧に無いパス + Accept: application/xml', { method: 'GET', url: '/nowhere', headers: { accept: 'application/xml' } }, 404, null],
  ['注文への DELETE + Accept: application/xml', { method: 'DELETE', url: `/orders/${orderId}`, headers: { accept: 'application/xml' } }, 405, 'GET, HEAD'],
  ['注文への DELETE + application/json の壊れた本文', { method: 'DELETE', url: `/orders/${orderId}`, headers: { 'content-type': 'application/json' }, payload: '{' }, 405, 'GET, HEAD'],
  ['一覧に無いパスへの 2 MiB の POST', { method: 'POST', url: '/nowhere', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ pad: 'x'.repeat(2 * 1024 * 1024) }) }, 404, null],
  ['POST + Accept: application/xml + text/plain', { method: 'POST', url: '/orders', headers: { accept: 'application/xml', 'content-type': 'text/plain' }, payload: 'x' }, 406, null],
  ['text/plain + 壊れた JSON', { method: 'POST', url: '/orders', headers: { 'content-type': 'text/plain' }, payload: '{"lines":' }, 415, null],
  ['101 文字の注文 ID + Accept: application/xml', { method: 'GET', url: `/orders/${'a'.repeat(101)}`, headers: { accept: 'application/xml' } }, 406, null],
  ['壊れた符号化の注文 ID への DELETE', { method: 'DELETE', url: '/orders/%FF' }, 405, 'GET, HEAD'],
  ['一覧に無いパスの壊れた符号化', { method: 'PUT', url: '/nowhere/%FF' }, 404, null],
  ['101 文字の区切りの後ろに続きのある、一覧に無いパス', { method: 'GET', url: `/orders/${'a'.repeat(101)}/x` }, 404, null],
  ['101 文字の区切りの後ろに続きのある、一覧に無いパス + Accept: application/xml', { method: 'GET', url: `/orders/${'a'.repeat(101)}/x`, headers: { accept: 'application/xml' } }, 404, null],
  ['101 文字の区切りの後ろに続きのある、一覧に無いパスへの POST', { method: 'POST', url: `/orders/${'a'.repeat(101)}/x`, payload: goodOrder }, 404, null],
  ['101 文字の注文 ID への POST', { method: 'POST', url: `/orders/${'a'.repeat(101)}`, payload: goodOrder }, 405, 'GET, HEAD'],
] satisfies [string, InjectOptions, number, string | null][])('確かめる順: %s は %s', async (_label, request, status, allow) => {
  const { app } = await appWith();
  const response = await app.inject(request);
  expect(response.statusCode).toBe(status);
  expect(response.headers.allow ?? null).toBe(allow);
  problemOf(response);
});

it('確かめる順: text/plain で 1 MiB を超える本文の注文は、本文の大きさの 413 より先に、Content-Type の 415 を返す', async () => {
  const { app } = await appWith();
  const response = await app.inject({ method: 'POST', url: '/orders', headers: { 'content-type': 'text/plain' }, payload: 'x'.repeat(2 * 1024 * 1024) });
  expect(response.statusCode).toBe(415);
  problemOf(response);
});

it('Content-Length より短い本文の注文は、本文を読めない invalid-request で、予期しない誤り (500) にしない', async () => {
  const log = captureLog();
  const { app } = await appWith({ logStream: log.stream });
  const response = await app.inject({ method: 'POST', url: '/orders', headers: { 'content-type': 'application/json', 'content-length': '50' }, payload: '{}' });
  expect(response.statusCode).toBe(400);
  expect(problemOf(response).errors).toEqual([{ pointer: '', detail: unreadableBodyDetail }]);
  expect(log.lines).toEqual([]);
});

it('Accept が application/json を受け入れない注文するは、406 を返し、注文を記録しない', async () => {
  const { app, dependencies } = await appWith();
  const response = await app.inject({ method: 'POST', url: '/orders', headers: { accept: 'application/xml' }, payload: goodOrder });
  expect(response.statusCode).toBe(406);
  expect(await dependencies.orders.findById(OrderId.of(orderId))).toBeUndefined();
});

it.each([
  ['長い注文 ID (101 文字)', `/orders/${'a'.repeat(101)}`],
  ['壊れた百分率符号化 (%zz)', '/orders/%zz'],
  ['UTF-8 として読めない符号化 (%FF)', '/orders/%FF'],
  ['固定の部分も符号化したパス', '/%6Frders/%zz'],
  ['大文字の注文 ID', `/orders/${orderId.toUpperCase()}`],
])('UUID の形でない注文 ID (%s) は、注文が無い 404', async (_label, url) => {
  const { app } = await appWith();
  await app.inject({ method: 'POST', url: '/orders', payload: goodOrder });
  const response = await app.inject({ method: 'GET', url });
  expect(response.statusCode).toBe(404);
  expect(problemOf(response).type).toBe('/problems/order-not-found');
});

it('パスの注文 ID は百分率符号化を解いた後で比べ、unreserved の文字を符号化しても同じ注文を返す', async () => {
  const { app } = await appWith();
  await app.inject({ method: 'POST', url: '/orders', payload: goodOrder });
  const response = await app.inject({ method: 'GET', url: `/orders/${orderId.replaceAll('-', '%2D').replace('a', '%61')}` });
  expect(response.statusCode).toBe(200);
  expect(response.json().orderId).toBe(orderId);
});

it('パスの変数を持つ操作は注文を確かめるだけ (frameworkErrors が、パスの変数を読めない要求を注文が無い 404 にする前提)', () => {
  expect(operations.filter((operation) => operation.path.includes('{')).map((operation) => operation.operationId)).toEqual(['getOrder']);
});

it('HEAD は GET のあるパスで受け付け、GET と同じヘッダを本文なしで返す。無い注文の HEAD は 404 の問題の詳細のヘッダだけ', async () => {
  const { app } = await appWith();
  await app.inject({ method: 'POST', url: '/orders', payload: goodOrder });
  const get = await app.inject({ method: 'GET', url: `/orders/${orderId}` });
  const head = await app.inject({ method: 'HEAD', url: `/orders/${orderId}` });
  expect(head.statusCode).toBe(200);
  expect(head.body).toBe('');
  expect(head.headers['content-type']).toBe(get.headers['content-type']);
  expect(head.headers['content-length']).toBe(get.headers['content-length']);
  const missing = await app.inject({ method: 'HEAD', url: `/orders/${missingOrderId}` });
  expect(missing.statusCode).toBe(404);
  problemOf(missing, 'HEAD');
});

it('実際の HTTP で、仕様に無いメソッド (Schemathesis が送るもの) は、どちらのパスでも 405 と Allow を返す', async () => {
  const { app } = await appWith();
  const port = await listening(app);
  const cases: [string, string, string][] = [
    ['/orders', 'POST', 'GET PUT DELETE OPTIONS PATCH TRACE QUERY HEAD'],
    [`/orders/${orderId}`, 'GET, HEAD', 'PUT POST DELETE OPTIONS PATCH TRACE QUERY'],
  ];
  for (const [path, allow, methods] of cases) {
    for (const method of methods.split(' ')) {
      const response = await send(port, `${method} ${path} HTTP/1.1\r\nHost: x\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
      expect(response.statusLine, `${method} ${path}`).toBe('HTTP/1.1 405 Method Not Allowed');
      expect(response.headers.allow, `${method} ${path}`).toBe(allow);
      problemOf({ statusCode: 405, headers: response.headers, body: response.body }, method);
    }
  }
});

it.each([
  ['GET http://x/nowhere', 'about:blank 404', undefined],
  ['GET http://x/orders/%zz', '/problems/order-not-found 404', undefined],
  ['GET http://x:8080/orders/%zz', '/problems/order-not-found 404', undefined],
  ['GET http://u@x/orders/%zz', '/problems/order-not-found 404', undefined],
  ['GET http://%C3%A9/nowhere', 'about:blank 404', undefined],
  ['GET http://%C3%A9/nowhere/%zz', 'about:blank 404', undefined],
  [`DELETE http://%C3%A9/orders/${orderId}`, 'about:blank 405', 'GET, HEAD'],
  ['GET HTTP://%C3%A9/nowhere', 'about:blank 404', undefined],
  ['GET http://x?/orders', 'about:blank 404', undefined],
  [`GET /orders?${'a'.repeat(101)}`, 'about:blank 405', 'POST'],
  ['GET http:///nowhere', 'about:blank 400', undefined],
  ['POST http:///orders', 'about:blank 400', undefined],
  ['GET http://@/nowhere', 'about:blank 400', undefined],
  ['GET http://x:99999/orders', 'about:blank 400', undefined],
  ['GET http://x/orders/%zz#x', 'about:blank 400', undefined],
  [`GET /orders#${'a'.repeat(101)}`, 'about:blank 405', 'POST'],
] satisfies [string, string, string | undefined][])('実際の HTTP で、要求行のパスはルータと同じく読み (absolute-form は scheme と authority を外し、クエリと # の後ろを除く)、URI として読めない absolute-form は 400 を返す: %s は %s', async (line, expected, allow) => {
  const { app } = await appWith();
  const port = await listening(app);
  const response = await send(port, `${line} HTTP/1.1\r\nHost: x\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
  const status = Number(response.statusLine.split(' ')[1]);
  expect(`${problemOf({ statusCode: status, headers: response.headers, body: response.body }).type} ${status}`).toBe(expected);
  expect(response.headers.allow).toBe(allow);
});

it.each(['POST http://x', 'DELETE http://x?/orders'])('実際の HTTP で、パスの無い absolute-form はパスを / と読む (RFC 9110 の 4.2.3): / のルートがあれば、%s は 405 とそのルートの Allow を返す', async (line) => {
  const dependencies = await memoryDependencies(acceptancePreconditions);
  const app = await buildTestApp(spec, dependencies, {
    beforeRoutes: async (target) => {
      target.get('/', async () => ({}));
    },
  });
  apps.push(app);
  const port = await listening(app);
  const response = await send(port, `${line} HTTP/1.1\r\nHost: x\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
  expect(response.statusLine).toBe('HTTP/1.1 405 Method Not Allowed');
  expect(response.headers.allow).toBe('GET, HEAD');
  problemOf({ statusCode: 405, headers: response.headers, body: response.body });
});

it('成功の応答の Content-Type は charset の無い application/json', async () => {
  const { app } = await appWith();
  const placed = await app.inject({ method: 'POST', url: '/orders', payload: goodOrder });
  expect(placed.headers['content-type']).toBe('application/json');
  const got = await app.inject({ method: 'GET', url: `/orders/${orderId}` });
  expect(got.headers['content-type']).toBe('application/json');
});

it('予期しない誤りは 500 で、本文に例外の文を載せず、本文とログに同じ追跡 ID (UUID の版 4) を載せる (機能でない要件)', async () => {
  const log = captureLog();
  const { app } = await appWith({ failInventory: true, logStream: log.stream });
  const response = await app.inject({ method: 'POST', url: '/orders', payload: goodOrder });
  expect(response.statusCode).toBe(500);
  const body = problemOf(response);
  expect(response.body).not.toContain('secret');
  expect(String(body.trackingId)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const errors = log.lines.filter((line) => line.level === 50);
  expect(errors).toHaveLength(1);
  expect(errors[0]?.trackingId).toBe(body.trackingId);
  expect((errors[0]?.err as { message?: string }).message).toBe('secret: connection to db-01 refused');
  expect(log.lines.filter((line) => line.level !== 50)).toEqual([]);
});

it('誤りを写す途中で投げても、例外の文を載せない 500 を返し、ログに残す', async () => {
  const log = captureLog();
  const dependencies = await memoryDependencies(acceptancePreconditions);
  const app = await buildTestApp(spec, dependencies, {
    logStream: log.stream,
    beforeRoutes: async (target) => {
      target.get('/broken', async () => {
        const error = new Error('secret: original');
        Object.defineProperty(error, 'code', {
          get() {
            throw new Error('secret: while mapping');
          },
        });
        throw error;
      });
    },
  });
  apps.push(app);
  const response = await app.inject({ method: 'GET', url: '/broken' });
  expect(response.statusCode).toBe(500);
  expect(problemOf(response).type).toBe('/problems/internal-error');
  expect(response.body).not.toContain('secret');
  expect(log.lines.filter((line) => line.level === 50).map((line) => line.msg)).toEqual(['failed to map an error']);
});

it('まだ実装していない操作の 501 は、ハンドラが about:blank の ProblemError を投げて返せる', async () => {
  const dependencies = await memoryDependencies(acceptancePreconditions);
  const app = await buildTestApp(spec, dependencies, {
    beforeRoutes: async (target) => {
      target.post('/not-yet', async () => {
        throw new ProblemError(aboutBlank(501));
      });
    },
  });
  apps.push(app);
  const response = await app.inject({ method: 'POST', url: '/not-yet' });
  expect(response.statusCode).toBe(501);
  expect(problemOf(response)).toEqual({ type: 'about:blank', title: 'Not Implemented', status: 501 });
});
