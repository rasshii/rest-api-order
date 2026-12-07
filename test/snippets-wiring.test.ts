/*
 * uv (Schemathesis) の要る記事の例を回す道筋の結び付きを、CI を回さずに確かめる (npm run verify で落ちる)。
 * CI の job spec → npm script test:snippets:uv → Vitest の設定 vitest.uv.config.ts → test/snippets-uv.test.ts の順につながり、
 * 既定の設定 (vitest.config.ts) は、そのファイルを外す。どこかが切れると、spec の job が st を回さずに green になる。
 * 確かめ 1 つを it 1 つにして、どの確かめで落ちたかを it の名前で読めるようにする。サーバーは起こさない。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { configDefaults } from 'vitest/config';
import { parse } from 'yaml';
import defaultConfig from '../vitest.config.ts';
import uvConfig from '../vitest.uv.config.ts';
import {
  readServersFile,
  repeatedUvNames,
  specAppPort,
  uvCommandsOutsideList,
  uvNamesInCommands,
  uvNamesWithoutCmd,
} from './support/snippets.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = fileURLToPath(new URL('./snippets/', import.meta.url));
const uvTestFile = 'test/snippets-uv.test.ts';

interface Step {
  run?: string;
  if?: unknown;
  'continue-on-error'?: unknown;
}
interface Job {
  'runs-on'?: unknown;
  if?: unknown;
  'continue-on-error'?: unknown;
  steps?: Step[];
}

/** ci.yml を YAML として読む。読めなければ例外 (ci.yml を読むほかの it も、それで落ちる)。 */
function readWorkflow(): { jobs?: Record<string, Job> } {
  return parse(readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8')) as { jobs?: Record<string, Job> };
}

/** job spec。無ければ例外。 */
function specJob(): Job {
  const job = readWorkflow().jobs?.spec;
  if (job === undefined) throw new Error('ci.yml に job spec が無い');
  return job;
}

describe('CI の job spec', () => {
  it('ci.yml を YAML として読める', () => {
    expect(readWorkflow()).toBeTypeOf('object');
  });

  it('job spec が、期待値を作った機と同じ CPU の種類の runner (ubuntu-24.04-arm) で回る', () => {
    expect(specJob()['runs-on']).toBe('ubuntu-24.04-arm');
  });

  it('job spec に if が無い (skipped の job は workflow を落とさない)', () => {
    expect(specJob()).not.toHaveProperty('if');
  });

  it('job spec の step に if が無い', () => {
    expect((specJob().steps ?? []).filter((step) => 'if' in step)).toEqual([]);
  });

  it('job spec に continue-on-error が無い', () => {
    expect(specJob()).not.toHaveProperty('continue-on-error');
  });

  it('job spec の step に continue-on-error が無い', () => {
    expect((specJob().steps ?? []).filter((step) => 'continue-on-error' in step)).toEqual([]);
  });

  it('job spec が npm run test:snippets:uv を回す', () => {
    expect((specJob().steps ?? []).map((step) => step.run)).toContain('npm run test:snippets:uv');
  });
});

describe('npm script と Vitest の設定', () => {
  it('npm script test:snippets:uv が、uv の例の設定で Vitest を回す', () => {
    const scripts = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;
    expect(scripts['test:snippets:uv']).toBe('vitest run --config vitest.uv.config.ts');
  });

  it('uv の例の設定は、uv の例のファイルだけを含める', () => {
    expect(uvConfig.test?.include).toEqual([uvTestFile]);
  });

  it('既定の設定は、uv の例のファイルを外す', () => {
    expect(defaultConfig.test?.exclude).toContain(uvTestFile);
  });

  it('既定の設定は、Vitest の既定の除外 (node_modules など) を残す', () => {
    // exclude を書くと、Vitest は既定の除外に足すのでなく置き換える。落とすと node_modules のテストのファイルまで拾う。
    expect(defaultConfig.test?.exclude).toEqual(expect.arrayContaining([...configDefaults.exclude]));
  });
});

describe('servers.json の uv', () => {
  const servers = readServersFile(dir);

  it('uv の名前には、すべて .cmd のファイルがある', () => {
    expect(uvNamesWithoutCmd(dir, servers)).toEqual([]);
  });

  it('uv の名前は commands に無い (uv の例はサーバーを使わない)', () => {
    expect(uvNamesInCommands(servers)).toEqual([]);
  });

  it('uv に同じ名前を 2 度書いていない', () => {
    expect(repeatedUvNames(servers)).toEqual([]);
  });

  it('uv を使う .cmd (npm run test:spec を呼ぶか、uv で始まる行がある) は、すべて uv にある', () => {
    expect(uvCommandsOutsideList(dir, servers)).toEqual([]);
  });

  it('test:spec のアプリのポートが、servers.json のどのサーバーのポートとも重ならない', () => {
    expect(Object.values(servers.servers).map((spec) => spec.port)).not.toContain(specAppPort);
  });
});
