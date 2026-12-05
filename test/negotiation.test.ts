/*
 * Accept が application/json を受け入れるかの判定 (app/negotiation.ts) を、表現の決まり (docs/api-design/representation.md のメディアタイプの節) の境目で確かめる。
 */
import { expect, it } from 'vitest';
import { acceptsJson } from '../app/negotiation.ts';

/** Accept の値、受け入れるか、どの境目か。 */
const table: [string | undefined, boolean, string][] = [
  [undefined, true, 'Accept が無い'],
  ['application/json', true, '同じ型'],
  ['application/xml', false, '当たる範囲が無い'],
  ['text/html', false, '当たる範囲が無い'],
  ['APPLICATION/JSON', true, 'type と subtype は大文字小文字を区別しない'],
  ['application/json; charset=utf-8', true, 'q のほかのパラメータは見ない'],
  ['application/*', true, 'application/* が当たる'],
  ['*/*', true, '*/* が当たる'],
  ['application/*;q=0', false, '当たる範囲の q が 0'],
  ['application/json;q=0, */*', false, '最も具体的な範囲の q が 0'],
  ['*/*;q=0, application/json', true, '最も具体的な範囲の q が 0 でない'],
  ['application/*;q=0, application/json;q=0.1', true, '最も具体的な範囲の q が 0 でない'],
  ['text/html, application/json;q=0.1', true, 'ほかの型と並べても当たる'],
  ['application/json;Q=0', false, 'q の名前は大文字小文字を区別しない'],
  ['application/json ; q=0', false, '; の前後の空白'],
  ['application/json;q=0.000', false, '0 と読める q (小数 3 桁まで)'],
  ['application/json;q=0.0000', true, '0 と読める形でない q は 0 でない'],
  ['application/json;q=1.5', true, '形の誤った q は 0 でない'],
  ['application/json;q=1.5, text/html', true, '形の誤った q の範囲も当たる範囲に数える'],
  ['application/json;charset=utf-8;q=0, application/json', true, '同じ具体度の範囲が 2 つあれば、最も大きい q を取る'],
  ['application/json, application/json;q=0', true, '同じ具体度の範囲が 2 つあれば、並びに依らず最も大きい q を取る'],
  ['application/json;foo="a,b";q=0', false, '引用符の中のカンマでは要素を分けない'],
  ['application/json;foo="x;q=0;y";q=1', true, '引用符の中の ; ではパラメータを分けない'],
  ['application/json;foo="a\\",b";q=0', false, '引用符の中の \\" は引用の終わりでない'],
  ['garbage', false, 'type/subtype の形で読めない要素は範囲に数えない'],
  ['', false, '値が空の Accept は、当たる範囲が無い'],
  ['*/json', false, 'application/json に当たる範囲でない'],
];

it('Accept の判定は、表現の決まりの境目の表のとおり', () => {
  for (const [accept, expected, boundary] of table) {
    expect(acceptsJson(accept), `Accept: ${String(accept)} (${boundary})`).toBe(expected);
  }
});
