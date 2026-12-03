import type { TransactionBoundary } from '../application/transaction-boundary.ts';

/**
 * 境界のメモリ上の実装。単位を、届いた順に 1 つずつ流す (前の単位が終わるまで、次の単位を始めない)。
 * 単位の途中で例外が出ても、先に保存したものは戻さない。
 */
export class SerialTransactionBoundary implements TransactionBoundary {
  #tail: Promise<unknown> = Promise.resolve();

  run<T>(work: () => Promise<T>): Promise<T> {
    const result = this.#tail.then(work);
    // 前の単位が失敗しても次の単位を流すよう、鎖には失敗を捨てた形をつなぐ (失敗は result を待つ呼び出し側に届く)。
    this.#tail = result.catch(() => undefined);
    return result;
  }
}
