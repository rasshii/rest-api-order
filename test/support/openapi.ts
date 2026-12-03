/*
 * 注文 API の仕様 (openapi/ に分けたもの) を読み、テストから使える形にする処理。
 * 仕様の入口のパスを変えるときに直す所は、specEntry の説明に挙げる。
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import type { ValidateFunction } from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
import { parse } from 'yaml';
import { runRedocly } from './redocly.ts';

/**
 * 仕様の入口 (サンプルリポジトリの root からの相対パス)。テストのコードはこの名前で引く。
 * 次の 2 つのファイルも同じパスを書く。どちらも JSON でこの名前を引けないので、入口を変えたらそれらも直す。
 * - package.json の lint と bundle の script
 * - test/snippets/servers.json の spec (値を作るモックの応答を、どの仕様のスキーマで確かめるか)
 */
export const specEntry = 'openapi/openapi.yaml';

/**
 * 分けた仕様を一時のファイルに束ね、内部の参照 ('#/components/...') だけを持つ 1 つの文書にして返す。
 * npm run bundle が作る dist/ は読まない。元を直して束ね直し忘れると、テストが古い仕様を確かめて通るため。
 * entry はサンプルリポジトリの root からの相対パス。照合の土台の自己テストは、試しの仕様 (test/fixtures/) を渡す。
 */
export function loadSpec(entry = specEntry): unknown {
  const dir = mkdtempSync(join(tmpdir(), 'rest-api-order-spec-'));
  try {
    const out = join(dir, 'openapi.yaml');
    const result = runRedocly(['bundle', entry, '--output', out]);
    if (result.status !== 0) throw new Error(`仕様を束ねられない:\n${result.stderr}`);
    return parse(readFileSync(out, 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 値の中の、名前で並ぶオブジェクト (paths・components の各部など)。無ければ空。 */
export function entries(value: unknown): [string, unknown][] {
  return isRecord(value) ? Object.entries(value) : [];
}

/** Path Item で操作を表すフィールド (OpenAPI 3.1 の HTTP のメソッド)。 */
export const methods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

/**
 * Path Item に書いてよい操作でないキー。ほかのキー ($ref を含む) は、操作を見落とさないよう誤りにする。
 * 束ねた文書では、分けたファイルを指す Path Item の $ref は中身に置き換わっている。
 */
const pathItemKeys = ['summary', 'description', 'servers', 'parameters'];

/**
 * 束ねた仕様の操作を、メソッド (大文字)・パス・operationId の組で返す。
 * operationId の無い操作と、Path Item の知らないキーは、黙って抜かずに problems に入れる。
 */
export function specOperations(spec: unknown, problems: string[]): { method: string; path: string; operationId: string }[] {
  const operations: { method: string; path: string; operationId: string }[] = [];
  for (const [path, item] of entries(isRecord(spec) ? spec.paths : undefined)) {
    for (const [key, operation] of entries(item)) {
      if (!methods.includes(key)) {
        if (!pathItemKeys.includes(key)) problems.push(`${path} の Path Item に、操作でない知らないキー ${key} がある`);
        continue;
      }
      if (!isRecord(operation) || typeof operation.operationId !== 'string') {
        problems.push(`${key.toUpperCase()} ${path} に operationId が無い`);
        continue;
      }
      operations.push({ method: key.toUpperCase(), path, operationId: operation.operationId });
    }
  }
  return operations;
}

/** '#/components/<種類>/<名前>' の参照なら名前を、そうでなければ undefined を返す。 */
export function refName(value: unknown, kind: string): string | undefined {
  if (!isRecord(value) || typeof value.$ref !== 'string') return undefined;
  const prefix = `#/components/${kind}/`;
  return value.$ref.startsWith(prefix) ? value.$ref.slice(prefix.length) : undefined;
}

/**
 * 束ねた仕様の components/schemas から、名前で部品のスキーマをそのまま返す。無ければ投げる。
 * componentsValidator と違い検証器に登録しないので、アプリと同じ検証器 (createValidator) でコンパイルしたいテストが使う。
 * その検証器は仕様の部品を登録していないので、$ref を持つ部品はコンパイルできない (MissingRefError)。$ref の無い部品か、部品の中の $ref の無いスキーマに使う。
 */
export function componentSchema(spec: unknown, name: string): Record<string, unknown> {
  const schemas = isRecord(spec) && isRecord(spec.components) ? spec.components.schemas : undefined;
  const schema = isRecord(schemas) ? schemas[name] : undefined;
  if (!isRecord(schema)) throw new Error(`仕様の components/schemas に ${name} が無い`);
  return schema;
}

/**
 * 操作の requestBody と応答 (部品の応答の参照もたどる) の Media Type Object を、置き場の名前とともに返す。
 * components/responses に無い名前を指す応答の参照は、その応答の例を照らさずに抜けないよう、problems に足す。
 */
export function mediaTypes(spec: unknown, problems: string[] = []): { where: string; media: unknown }[] {
  const found: { where: string; media: unknown }[] = [];
  const paths = isRecord(spec) ? spec.paths : undefined;
  for (const [path, item] of entries(paths)) {
    for (const [method, operation] of entries(item).filter(([key]) => methods.includes(key))) {
      const where = `${method.toUpperCase()} ${path}`;
      const body = isRecord(operation) ? operation.requestBody : undefined;
      for (const [type, media] of entries(isRecord(body) ? body.content : undefined)) {
        found.push({ where: `${where} のリクエストの ${type}`, media });
      }
      for (const [code, response] of entries(isRecord(operation) ? operation.responses : undefined)) {
        const resolved = resolveResponse(spec, response);
        const name = refName(response, 'responses');
        if (name !== undefined && !isRecord(resolved)) problems.push(`${where} の ${code} が、components/responses に無い ${name} を指す`);
        for (const [type, media] of entries(isRecord(resolved) ? resolved.content : undefined)) {
          found.push({ where: `${where} の ${code} の ${type}`, media });
        }
      }
    }
  }
  return found;
}

/** 応答 (Response Object か、'#/components/responses/<名前>' の参照) を、参照をたどった Response Object にする。 */
export function resolveResponse(spec: unknown, response: unknown): unknown {
  const name = refName(response, 'responses');
  if (name === undefined) return response;
  const components = isRecord(spec) && isRecord(spec.components) ? spec.components : {};
  return isRecord(components.responses) ? components.responses[name] : undefined;
}

/** 文書の中の参照 ('#/...') を、検証器に登録した文書 (openapi.json) の中の参照に書き換える。 */
function rebase(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(rebase);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [key, key === '$ref' && typeof v === 'string' && v.startsWith('#/') ? `openapi.json${v}` : rebase(v)]),
  );
}

/**
 * 仕様の components/schemas の部品を JSON Schema 2020-12 の検証器に登録する。部品の名前で検証の関数を引く byName と、
 * 仕様の中のスキーマ (部品への '#/components/schemas/<名前>' の参照を含んでよい) をコンパイルする compile を返す。
 * 仕様の文書は JSON Schema ではない (openapi・paths などを持つ) ので、components/schemas だけを持つ文書に包んで登録する。
 * 部品どうしの参照は、包んだ文書の中で解決する。format (email・date-time など) も検証する。
 */
export function componentsValidator(spec: unknown): { byName: (name: string) => ValidateFunction; compile: (schema: unknown) => ValidateFunction } {
  const schemas = (spec as { components?: { schemas?: unknown } }).components?.schemas;
  if (typeof schemas !== 'object' || schemas === null) throw new Error('仕様に components/schemas が無い');
  const ajv = new Ajv2020({ allErrors: true });
  formats.default(ajv);
  // 包んだ文書の最上位の components は、JSON Schema のキーワードでないことを検証器に知らせる。
  ajv.addVocabulary(['components']);
  ajv.addSchema({ $id: 'openapi.json', components: { schemas } });
  return {
    byName: (name) => {
      const validate = ajv.getSchema(`openapi.json#/components/schemas/${name}`);
      if (validate === undefined) throw new Error(`仕様の components/schemas に ${name} が無い`);
      return validate;
    },
    compile: (schema) => ajv.compile(rebase(schema) as object),
  };
}
