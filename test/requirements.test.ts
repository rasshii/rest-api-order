/*
 * 受け入れ条件の文書 (docs/requirements/stories.md) と、受け入れ条件のテスト (acceptance.test.ts) の名前がそろっていることを確かめる。
 * 片方だけを直すと、文書とテストが別の受け入れ条件を指すようになるため。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

const stories = readFileSync(fileURLToPath(new URL('../docs/requirements/stories.md', import.meta.url)), 'utf8');
const acceptanceTests = readFileSync(fileURLToPath(new URL('./acceptance.test.ts', import.meta.url)), 'utf8');

/** 「ストーリーの名前 > 受け入れ条件の見出しの文」を、書いた順に返す。 */
function criteriaInStories(markdown: string): string[] {
  const result: string[] = [];
  let story = '';
  for (const match of markdown.matchAll(/^## ストーリー: (.+)$|^### 受け入れ条件: (.+)$/gm)) {
    if (match[1] !== undefined) story = match[1];
    else result.push(`${story} > ${match[2]}`);
  }
  return result;
}

/**
 * 注釈 (行の注釈とブロックの注釈) を同じ長さの空白に置き換えた source。注釈にした it.todo や it の名前を、テストとして拾わないため。
 * 注釈の位置は、TypeScript の構文木の各ノードの前後から取る。文字の並びで探すと、文字列や template literal の中の // を注釈と取り違える。
 */
function withoutComments(source: string): string {
  const file = ts.createSourceFile('acceptance.test.ts', source, ts.ScriptTarget.Latest, true);
  const comments = new Map<number, number>();
  const collect = (position: number) => {
    for (const range of [...(ts.getLeadingCommentRanges(source, position) ?? []), ...(ts.getTrailingCommentRanges(source, position) ?? [])]) {
      comments.set(range.pos, range.end);
    }
  };
  const visit = (node: ts.Node) => {
    collect(node.pos);
    collect(node.end);
    for (const child of node.getChildren(file)) visit(child);
  };
  visit(file);
  let result = source;
  for (const [start, end] of comments) {
    result = result.slice(0, start) + ' '.repeat(end - start) + result.slice(end);
  }
  return result;
}

/** 「describe の名前 > テストの名前」を、書いた順に返す。 */
function namesInTests(source: string): string[] {
  const result: string[] = [];
  let suite = '';
  for (const match of source.matchAll(/\bdescribe\('([^']+)'|\bit(?:\.todo)?\('([^']+)'/g)) {
    if (match[1] !== undefined) suite = match[1];
    else result.push(`${suite} > ${match[2]}`);
  }
  return result;
}

it('受け入れ条件の文書とテストが、同じストーリーの同じ受け入れ条件を同じ順に持つ', () => {
  const criteria = criteriaInStories(stories);
  expect(criteria.length).toBeGreaterThan(0);
  expect(namesInTests(withoutComments(acceptanceTests))).toEqual(criteria);
});

it('Given が「」で引く受け入れ条件は、どれも受け入れ条件の見出しの文と同じ', () => {
  // 引いた見出しを直し忘れると、Given が、どこにも無い受け入れ条件を前提にする。
  const headings = criteriaInStories(stories).map((criterion) => criterion.slice(criterion.indexOf(' > ') + ' > '.length));
  const givenLines = stories.split(/\r?\n/).filter((line) => line.startsWith('- **Given** '));
  const quoted = givenLines.flatMap((line) => [...line.matchAll(/「([^」]+)」/g)].map((match) => match[1]));
  expect(quoted.length).toBeGreaterThan(0);
  expect(quoted.filter((text) => !headings.includes(text))).toEqual([]);
});
