/*
 * run-all.sh が作った変種 (仕様の YAML と glue.ts の偽の状態) が、狙った所だけを変えたことを確かめる。
 * 変種ごとに、元へ狙った変更を当てた期待を作り、変種と同じかを比べる (YAML は読んだ値で比べ、キーの並びは見ない)。
 * 変種を作る awk と sed は字面 (字下げ・クォート・並び) に合わせてあり、元の形が変わると当たらずに元のままの変種を作るので、
 * 期待が元と同じになる変更も誤りにする。1 つでも違えば終了コード 1 で、run-all.sh は確かめを回す前に止まる。
 * 使い方: node spike/check-variants.ts <元の仕様> <変種のディレクトリ>
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parse } from 'yaml';

type Node = Record<string, unknown>;

const [specPath = '', dir = ''] = process.argv.slice(2);
const readYaml = (path: string): Node => parse(readFileSync(path, 'utf8')) as Node;

/** キーを順にたどったオブジェクト。途中が無ければ投げる (変更を当てる場所が元に無いのは、元の形が変わったということ)。 */
function at(doc: Node, ...keys: string[]): Node {
  let node = doc;
  for (const key of keys) {
    const next = node[key];
    if (typeof next !== 'object' || next === null || Array.isArray(next)) throw new Error(`元に ${keys.join(' / ')} が無い`);
    node = next as Node;
  }
  return node;
}

/** 値の中の $ref のうち from を to に置き換え、置き換えた数を返す。 */
function replaceRefs(node: unknown, from: string, to: string): number {
  if (typeof node !== 'object' || node === null) return 0;
  let count = 0;
  for (const [key, value] of Object.entries(node)) {
    if (key === '$ref' && value === from) {
      (node as Node)[key] = to;
      count++;
    } else count += replaceRefs(value, from, to);
  }
  return count;
}

/** 消す変更。元にそのキーが無ければ投げる (消す前から無いと、変種が元のままでも期待と同じになる)。 */
function remove(node: Node, key: string): void {
  if (!(key in node)) throw new Error(`元に ${key} が無い`);
  delete node[key];
}

const requestSchema = (doc: Node, path: string): Node =>
  at(doc, 'paths', path, 'post', 'requestBody', 'content', 'application/json', 'schema');

const dialect2020 = 'https://json-schema.org/draft/2020-12/schema';
const trialPath = 'spike/trial-2020.yaml';
const yamlVariants: Record<string, { base: string; change: (doc: Node) => void }> = {
  'neg-example.yaml': { base: specPath, change: (d) => { at(d, 'components', 'schemas', 'ContactEmail').example = 'taro.test@example.com'; } },
  'neg-nullable.yaml': { base: specPath, change: (d) => { at(d, 'components', 'schemas', 'ContactEmail').nullable = true; } },
  'neg-example-response.yaml': { base: specPath, change: (d) => { at(d, 'components', 'schemas', 'Order', 'properties', 'status').example = 'PENDING'; } },
  'fs-skip.yaml': { base: specPath, change: (d) => { at(d, 'paths', '/orders/{orderId}', 'get')['x-no-fastify-config'] = true; } },
  'spec-dialect.yaml': { base: specPath, change: (d) => { d.jsonSchemaDialect = dialect2020; } },
  'fs-pathitem-ref.yaml': { base: specPath, change: (d) => { at(d, 'paths', '/orders/{orderId}'); at(d, 'paths')['/orders/{orderId}'] = { $ref: '#/components/pathItems/OrderById' }; } },
  'fs-external-ref.yaml': {
    base: specPath,
    change: (d) => {
      if (replaceRefs(d, '#/components/schemas/OrderId', './schemas/OrderId.yaml') === 0) throw new Error('元に OrderId の $ref が無い');
    },
  },
  'trial-dialect.yaml': { base: trialPath, change: (d) => { d.jsonSchemaDialect = dialect2020; } },
  'trial-oasdialect.yaml': { base: trialPath, change: (d) => { d.jsonSchemaDialect = 'https://spec.openapis.org/oas/3.1/dialect/base'; } },
  'trial-schema.yaml': { base: trialPath, change: (d) => { for (const path of Object.keys(at(d, 'paths'))) requestSchema(d, path).$schema = dialect2020; } },
  'trial-no-minitems.yaml': { base: trialPath, change: (d) => remove(requestSchema(d, '/prefix-items'), 'minItems') },
  'trial-no-type-object.yaml': { base: trialPath, change: (d) => remove(requestSchema(d, '/unevaluated-properties'), 'type') },
};

/** glue.ts のちょうど 1 行を置き換えるか消す変更。その行が glue.ts に 1 つでなければ投げる。 */
const glue = readFileSync('spike/glue.ts', 'utf8');
function replaceLine(from: string, to: string | null): string {
  const lines = glue.split('\n');
  const i = lines.indexOf(from);
  if (i === -1 || lines.indexOf(from, i + 1) !== -1) throw new Error(`glue.ts に次の行がちょうど 1 つではない: ${from}`);
  if (to === null) lines.splice(i, 1);
  else lines[i] = to;
  return lines.join('\n');
}
const getOrderCall = '  getOrder: { method: \'GET\', url: `/orders/${order.orderId}`, status: 200, body: order },';
const codeVariants: Record<string, () => string> = {
  'glue-mut-nohandler.ts': () => replaceLine('  getOrder: async () => order,', null),
  'glue-mut-body.ts': () => replaceLine(getOrderCall, getOrderCall.replace('body: order }', 'body: { ...order, total: 0 } }')),
  'glue-mut-nocall.ts': () => replaceLine(getOrderCall, null),
  'glue-mut-method.ts': () => replaceLine(getOrderCall, getOrderCall.replace("method: 'GET'", "method: 'POST'")),
  'glue-mut-url.ts': () => replaceLine(getOrderCall, getOrderCall.replace('`/orders/${order.orderId}`', '`/orders/${order.orderId}/lines`')),
};

const rows: { file: string; ok: boolean; reason: string }[] = [];
const check = (file: string, run: () => string): void => {
  try {
    rows.push({ file, ok: true, reason: run() });
  } catch (error) {
    rows.push({ file, ok: false, reason: (error as Error).message });
  }
};

for (const [file, v] of Object.entries(yamlVariants)) {
  check(file, () => {
    const base = readYaml(v.base);
    const expected = readYaml(v.base);
    v.change(expected);
    if (isDeepStrictEqual(expected, base)) throw new Error('期待が元と同じ');
    if (!isDeepStrictEqual(readYaml(join(dir, file)), expected)) throw new Error(`変種が期待と違う (元は ${v.base})`);
    return `元 (${v.base}) に狙った変更を当てたものと同じ`;
  });
}
for (const [file, expect] of Object.entries(codeVariants)) {
  check(file, () => {
    const expected = expect();
    if (readFileSync(join(dir, file), 'utf8') !== expected) throw new Error('変種が期待と違う (元は spike/glue.ts)');
    return '元 (spike/glue.ts) の 1 行を狙ったとおりに変えたものと同じ';
  });
}
const known = new Set([...Object.keys(yamlVariants), ...Object.keys(codeVariants)]);
for (const file of readdirSync(dir).filter((name) => !known.has(name))) rows.push({ file, ok: false, reason: '確かめの表に無いファイル' });

console.table(rows);
const failed = rows.filter((r) => !r.ok).length;
console.log(`変種の確かめ: ${rows.length - failed}/${rows.length} OK`);
process.exitCode = failed === 0 ? 0 : 1;
