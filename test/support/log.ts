/*
 * アプリのログ (pino の JSON 1 行) を集める出し先。buildApp・buildTestApp の logStream に渡し、500 のログを確かめる。
 */
import { Writable } from 'node:stream';

/** ログの 1 行を JSON として読んで lines に積む出し先。 */
export function captureLog(): { lines: Record<string, unknown>[]; stream: Writable } {
  const lines: Record<string, unknown>[] = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      for (const line of String(chunk).split('\n').filter((text) => text !== '')) lines.push(JSON.parse(line) as Record<string, unknown>);
      done();
    },
  });
  return { lines, stream };
}
