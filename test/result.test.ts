/*
 * Result (app/domain/result.ts) を作る関数が、ok で成功と失敗を分けられる値を返すことを確かめる。
 * ok を確かめずに value を読むと型の検査で落ちることは、test/domain.types.ts が確かめる。
 */
import { expect, it } from 'vitest';
import { err, ok, type Result } from '../app/domain/result.ts';

/** 成功と失敗の両方を返しうる関数の例。偶数なら半分を、奇数なら失敗 odd を返す。 */
function half(value: number): Result<number, 'odd'> {
  return value % 2 === 0 ? ok(value / 2) : err('odd');
}

it('ok は成功の値を、err は失敗の値を持ち、ok で分けて読める', () => {
  const read = (result: Result<number, 'odd'>) => (result.ok ? `value ${result.value}` : `error ${result.error}`);
  expect([half(4), half(3)].map(read)).toEqual(['value 2', 'error odd']);
});
