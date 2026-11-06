/*
 * spike の検証の器。glue.ts と glue-trial.ts が同じ名前で同じ設定を使うよう、設定はここにだけ書く。
 *   strict2020: Ajv2020 に { strict: true } と ajv-formats だけを渡す。strict: true は strictTypes・strictTuples・strictRequired も誤りにする
 *   glue-doc: glue の docs/schema2020.md (v4.12.0) の例の設定 (removeAdditional: 'all'・useDefaults・coerceTypes: 'array'・strict) に ajv-formats を足す
 *   fastify-default: 検証の器を差し替えない (Fastify の既定の Ajv)
 */
import type { FastifyInstance } from 'fastify';
import { Ajv2020 } from 'ajv/dist/2020.js';
import formats from 'ajv-formats';

export const validatorNames = ['strict2020', 'glue-doc', 'fastify-default'] as const;
export type ValidatorName = (typeof validatorNames)[number];

export function toValidatorName(value: string): ValidatorName {
  const found = validatorNames.find((name) => name === value);
  if (found === undefined) throw new Error(`検証の器は ${validatorNames.join('・')} のどれか (渡されたのは ${value})`);
  return found;
}

export function useValidator(app: FastifyInstance, name: ValidatorName): void {
  if (name === 'fastify-default') return;
  const ajv = name === 'strict2020'
    ? new Ajv2020({ strict: true })
    : new Ajv2020({ removeAdditional: 'all', useDefaults: true, coerceTypes: 'array', strict: true });
  formats.default(ajv);
  app.setValidatorCompiler(({ schema }) => ajv.compile(schema as object));
}
