/*
 * app/ の層どうしの依存の向きを確かめる。各ファイルの最上位の import と export … from を TypeScript の構文木で読み、決まりに無い向きが無いことを見る
 * (文字の並びで探すと、注釈の中の import の文を数え、複数行にまたがる import を取り違えるため)。
 * 拾うのは最上位の import の文と export … from の文だけで、import() (最上位の await import(…) も) と型の中の import('…') は読まない。
 * 決まり: domain/ は domain/ だけ、application/ は domain/ まで、infrastructure/ は application/ と domain/ まで、
 * handlers/ は application/・domain/・generated/ まで、app/ 直下 (アプリを組み立てる部品) はどれでも import してよい。
 * npm のパッケージは、domain/ と application/ が import しない。Node.js の組み込みは、domain/ では node:crypto だけを許す
 * (注文 ID を作る randomUUIDv7。注文 ID の形の決まりと作り方を同じ所に置くため)。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

const app = fileURLToPath(new URL('../app/', import.meta.url));
const layers = ['domain', 'application', 'infrastructure', 'handlers', 'generated'] as const;
type Layer = (typeof layers)[number] | 'root';

/** 層ごとに、import してよい app/ の中の層。 */
const allowedLayers: Record<Layer, readonly Layer[]> = {
  domain: ['domain'],
  application: ['application', 'domain'],
  infrastructure: ['infrastructure', 'application', 'domain'],
  handlers: ['handlers', 'application', 'domain', 'generated'],
  generated: ['generated'],
  root: ['root', ...layers],
};

/** 層ごとに、import してよいパッケージと組み込み。undefined は制限しない。 */
const allowedPackages: Partial<Record<Layer, readonly string[]>> = {
  domain: ['node:crypto'],
  application: [],
};

/**
 * app/ からの相対パスの、最初のディレクトリが層。app/ 直下のファイルは root。
 * 表に無いディレクトリでは投げる。root に数えると、そこのファイルが app/ のどの層も、どのパッケージも import できてしまうため。
 */
function layerOf(pathInApp: string): Layer {
  if (!pathInApp.includes(sep)) return 'root';
  const first = pathInApp.split(sep)[0];
  if (!(layers as readonly string[]).includes(first)) {
    throw new Error(`app/${first}/ は層の表に無い。表に足して向きを決めるか、表にある層に置く`);
  }
  return first as Layer;
}

/** ファイルの import と export … from のモジュールの指定。 */
function moduleSpecifiers(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  return source.statements.flatMap((statement) =>
    (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
    statement.moduleSpecifier !== undefined &&
    ts.isStringLiteral(statement.moduleSpecifier)
      ? [statement.moduleSpecifier.text]
      : [],
  );
}

it('app/ の各ファイルが、決まりに無い向きの層とパッケージを import しない', () => {
  // app/generated/ は hey-api が作るファイルで、決まりの外 (自分のコードは書かない)。
  const files = readdirSync(app, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.ts') && layerOf(path) !== 'generated')
    .sort();
  for (const layer of ['domain', 'application', 'infrastructure', 'handlers', 'root'] as const) {
    expect(files.filter((path) => layerOf(path) === layer).length, `${layer} のファイル`).toBeGreaterThan(0);
  }
  const problems: string[] = [];
  let checked = 0;
  for (const path of files) {
    const layer = layerOf(path);
    for (const specifier of moduleSpecifiers(join(app, path))) {
      checked++;
      if (specifier.startsWith('.')) {
        const target = relative(app, resolve(dirname(join(app, path)), specifier));
        if (target.startsWith('..') || !allowedLayers[layer].includes(layerOf(target))) {
          problems.push(`${path} (${layer}) が ${specifier} (${target.startsWith('..') ? 'app/ の外' : layerOf(target)}) を import する`);
        }
      } else if (allowedPackages[layer] !== undefined && !allowedPackages[layer].includes(specifier)) {
        problems.push(`${path} (${layer}) がパッケージか組み込み ${specifier} を import する`);
      }
    }
  }
  expect(checked).toBeGreaterThan(0);
  expect(problems).toEqual([]);
});
