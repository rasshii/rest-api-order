/*
 * 仕様のスキーマが使う JSON Schema のキーワードを一覧にし、draft-07 のメタスキーマに無いものと、type の配列で書いた null を挙げる。
 * draft-07 のキーワードは、ajv が同梱するメタスキーマ (ajv/dist/refs/json-schema-draft-07.json) の properties のキーとする。
 * 使い方: node spike/keywords.ts <仕様の YAML>
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parse } from 'yaml';

const require = createRequire(import.meta.url);
const draft07 = new Set(Object.keys(require('ajv/dist/refs/json-schema-draft-07.json').properties as object));

const spec = parse(readFileSync(process.argv[2] ?? '', 'utf8'));

// $ref の先は読まない。内部の $ref の先は components の下にあって同じ走査で数えるが、別のファイルへの $ref の先は数えられないので止める
const externalRefs: string[] = [];
const collectExternal = (node: unknown): void => {
  if (typeof node !== 'object' || node === null) return;
  for (const [key, value] of Object.entries(node)) {
    if (key === '$ref' && typeof value === 'string' && !value.startsWith('#')) externalRefs.push(value);
    else collectExternal(value);
  }
};
collectExternal(spec);
if (externalRefs.length > 0) {
  console.log(`別のファイルへの $ref があるので数えない (束ねた出力を渡す): ${externalRefs.join(', ')}`);
  process.exit(2);
}
const used = new Map<string, Set<string>>();
const typeArrays: string[] = [];

// 値が名前の表 (キーが名前で値がスキーマ) のキーワードと、値がスキーマの配列のキーワードと、値がスキーマのキーワード
const schemaMaps = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']);
const schemaArrays = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems']);
const schemaValues = new Set(['items', 'additionalProperties', 'not', 'if', 'then', 'else', 'contains', 'propertyNames', 'unevaluatedProperties', 'unevaluatedItems', 'additionalItems']);

function walkSchema(schema: unknown, at: string): void {
  if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) return;
  for (const [key, value] of Object.entries(schema)) {
    if (!used.has(key)) used.set(key, new Set());
    used.get(key)?.add(at);
    if (key === 'type' && Array.isArray(value)) typeArrays.push(`${at}: ${JSON.stringify(value)}`);
    if (schemaMaps.has(key) && typeof value === 'object' && value !== null) {
      for (const [name, sub] of Object.entries(value)) walkSchema(sub, `${at}/${key}/${name}`);
    } else if (schemaArrays.has(key) && Array.isArray(value)) {
      value.forEach((sub, i) => walkSchema(sub, `${at}/${key}/${i}`));
    } else if (schemaValues.has(key)) {
      walkSchema(value, `${at}/${key}`);
    }
  }
}

// 仕様の中でスキーマが置かれる場所: components/schemas、parameters と headers の schema、content の各メディアタイプの schema
function walkSpec(node: unknown, at: string): void {
  if (typeof node !== 'object' || node === null) return;
  if (Array.isArray(node)) {
    node.forEach((sub, i) => walkSpec(sub, `${at}/${i}`));
    return;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === 'schema') walkSchema(value, `${at}/schema`);
    else if (key === 'schemas' && at.endsWith('/components')) {
      for (const [name, sub] of Object.entries(value as object)) walkSchema(sub, `${at}/schemas/${name}`);
    } else if (key !== 'examples' && key !== 'example') walkSpec(value, `${at}/${key}`);
  }
}

walkSpec(spec, '#');
const rows = [...used.keys()].sort().map((k) => ({ keyword: k, inDraft07: draft07.has(k), places: used.get(k)?.size ?? 0 }));
console.table(rows);
const notInDraft07 = rows.filter((r) => !r.inDraft07).map((r) => r.keyword);
console.log(`draft-07 に無いキーワード: ${notInDraft07.length === 0 ? 'なし' : notInDraft07.join(', ')}`);
console.log(`type の配列: ${typeArrays.length === 0 ? 'なし' : typeArrays.join(' / ')}`);
