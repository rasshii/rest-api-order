/*
 * 境界のメモリ上の実装 (app/infrastructure/serial-transaction-boundary.ts) を直に確かめる。
 * 同時の注文が在庫を取り合わないことは、境界が前の単位が終わるまで次を始めないことに頼り、注文するのテストは結果の組を比べるだけで順を見ないため。
 */
import { expect, it } from 'vitest';
import { SerialTransactionBoundary } from '../app/infrastructure/serial-transaction-boundary.ts';

function unit(events: string[], name: string, wait: number, fail = false): () => Promise<string> {
  return () =>
    new Promise<string>((resolve, reject) => {
      events.push(`start ${name}`);
      setTimeout(() => {
        events.push(`end ${name}`);
        if (fail) reject(new Error(name));
        else resolve(name);
      }, wait);
    });
}

it('単位を届いた順に、前の単位が終わってから次を始める (後の単位のほうが早く終わる長さでも)', async () => {
  const boundary = new SerialTransactionBoundary();
  const events: string[] = [];
  const results = await Promise.all([boundary.run(unit(events, 'a', 30)), boundary.run(unit(events, 'b', 10)), boundary.run(unit(events, 'c', 0))]);
  expect(results).toEqual(['a', 'b', 'c']);
  expect(events).toEqual(['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
});

it('前の単位が例外で終わっても、次の単位を流し、例外はその単位の呼び出し側に届く', async () => {
  const boundary = new SerialTransactionBoundary();
  const events: string[] = [];
  const [failed, next] = await Promise.allSettled([boundary.run(unit(events, 'a', 10, true)), boundary.run(unit(events, 'b', 0))]);
  expect(failed).toEqual({ status: 'rejected', reason: new Error('a') });
  expect(next).toEqual({ status: 'fulfilled', value: 'b' });
  expect(events).toEqual(['start a', 'end a', 'start b', 'end b']);
});
