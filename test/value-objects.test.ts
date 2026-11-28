/*
 * 値オブジェクト (app/domain/) が、決まりに合う値でだけ作れ、値で等しさを比べ、インスタンスが列挙できる自分のプロパティを持たないことを確かめる。
 * インスタンスは toEqual で比べず、value か equals で比べる。状態を # のフィールドに持つので、
 * Vitest の toEqual と toStrictEqual は、値の違うインスタンスも等しいとみなす。
 * 型の検査で落ちる書き方 (外から new する・value に代入する・ID や数量と金額を取り違える) は test/domain.types.ts が確かめる。
 * 数量・金額・税率・商品 ID・連絡先メールアドレスについては、仕様のスキーマとの境目も、当てた値と形の範囲で確かめる。
 * リクエストに出る値が仕様より狭いと、仕様の検証を通ったリクエストが値オブジェクトを作るところで例外になり、
 * 応答に出る値が仕様より広いと、応答が仕様に合わなくなる。そのため、値オブジェクトは仕様と同じ値を通し、同じ値を断る。
 * 数量だけは、在庫の数量も表すので 0 も通す (注文明細の数量の 1 以上は注文の不変条件。docs/model/domain-model.md)。
 * 注文 ID は、仕様も OrderId.of も形を見ないので、境目を当てない (形を決めるときに見直す)。
 */
import { describe, expect, it } from 'vitest';
import { Amount } from '../app/domain/amount.ts';
import { ContactEmail } from '../app/domain/contact-email.ts';
import { OrderId, ProductId } from '../app/domain/ids.ts';
import { Quantity } from '../app/domain/quantity.ts';
import { TaxRate } from '../app/domain/tax-rate.ts';
import { createValidator } from '../app/validation.ts';
import { componentSchema, loadSpec } from './support/openapi.ts';

const spec = loadSpec();
const largestSafeInteger = Number.MAX_SAFE_INTEGER;
/** 数量と金額が断る、0 以上の安全な整数でない値。 */
const notNonNegativeSafeIntegers = [-1, 1.5, largestSafeInteger + 1, Number.NaN, Number.POSITIVE_INFINITY];

/** ローカル部が 64 文字で、全体が length 文字のアドレス。ドメインは 63 文字以下のラベルに分ける。 */
function addressOf(length: number): string {
  const labels: string[] = [];
  let rest = length - 65 - '.example.com'.length;
  while (rest > 0) {
    const size = Math.min(63, rest);
    labels.push('b'.repeat(size));
    rest -= size + 1;
  }
  const address = `${'a'.repeat(64)}@${labels.join('.')}.example.com`;
  if (address.length !== length) throw new Error(`${length} 文字のアドレスを作れない (${address.length} 文字になった)`);
  return address;
}

/** 連絡先メールアドレスの形と長さの境目に当てるアドレス。仕様が通すものと断るものの両方を含む。 */
const emailForms = [
  'taro@example.com',
  'taro',
  'taro@example',
  'a@b.c',
  'Taro@Example.COM',
  'taro.@example.com',
  'taro..jiro@example.com',
  '.taro@example.com',
  ' taro@example.com',
  'taro@example.com ',
  '"taro jiro"@example.com',
  'taro@[127.0.0.1]',
  'taro@localhost',
  'taro+tag@example.com',
  'たろう@example.com',
  'taro@例え.jp',
  'taro@@example.com',
  `${'a'.repeat(65)}@example.com`,
  addressOf(254),
  addressOf(255),
];

/** make が value を断ったか。断るときに投げるのは RangeError と決めているので、ほかの例外は断ったと数えずに投げ直す。 */
function rejects<T>(make: (value: T) => unknown, value: T): boolean {
  try {
    make(value);
    return false;
  } catch (error) {
    if (error instanceof RangeError) return true;
    throw error;
  }
}

/**
 * values のうち、仕様のスキーマ (アプリのリクエストと同じ検証器で確かめる) と make で、通すか断るかが食い違う値を返す。
 * 仕様が通す値か断る値のどちらかが無いと、境目を比べたことにならないので、そのときは落とす。
 */
function judgedDifferently<T>(schema: object, values: T[], make: (value: T) => unknown): { value: T; spec: boolean }[] {
  const specAccepts = createValidator().compile(schema);
  const judged = values.map((value) => ({ value, spec: specAccepts(value), valueObject: !rejects(make, value) }));
  expect(judged.some((form) => form.spec), '仕様が通す値が無い').toBe(true);
  expect(judged.some((form) => !form.spec), '仕様が断る値が無い').toBe(true);
  return judged.filter((form) => form.spec !== form.valueObject).map(({ value, spec }) => ({ value, spec }));
}

describe('数量', () => {
  it.each([0, 1, largestSafeInteger])('%s で作れ、value で読める', (value) => {
    expect(Quantity.of(value).value).toBe(value);
  });

  it.each(notNonNegativeSafeIntegers)('%s では作れない', (value) => {
    expect(() => Quantity.of(value)).toThrow(RangeError);
  });

  it('同じ値なら equals で等しく、違う値なら等しくない', () => {
    expect(Quantity.of(2).equals(Quantity.of(2))).toBe(true);
    expect(Quantity.of(2).equals(Quantity.of(3))).toBe(false);
  });
});

describe('金額', () => {
  it.each([0, 1050, largestSafeInteger])('%s で作れ、value で読める', (value) => {
    expect(Amount.of(value).value).toBe(value);
  });

  it.each(notNonNegativeSafeIntegers)('%s では作れない', (value) => {
    expect(() => Amount.of(value)).toThrow(RangeError);
  });

  it('同じ値なら equals で等しく、違う値なら等しくない', () => {
    expect(Amount.of(1050).equals(Amount.of(1050))).toBe(true);
    expect(Amount.of(1050).equals(Amount.of(1051))).toBe(false);
  });
});

describe('税率', () => {
  it.each([8, 10])('%s で作れ、value で読める', (value) => {
    expect(TaxRate.of(value).value).toBe(value);
  });

  it.each([0, 5, 9, 8.5, 100])('%s では作れない', (value) => {
    expect(() => TaxRate.of(value)).toThrow(RangeError);
  });

  it('同じ値なら equals で等しく、違う値なら等しくない', () => {
    expect(TaxRate.of(10).equals(TaxRate.of(10))).toBe(true);
    expect(TaxRate.of(10).equals(TaxRate.of(8))).toBe(false);
  });
});

describe('連絡先メールアドレス', () => {
  it.each([
    { name: 'taro@example.com', value: 'taro@example.com' },
    { name: 'taro.test@example.com', value: 'taro.test@example.com' },
    { name: 'taro@mail-1.example.com', value: 'taro@mail-1.example.com' },
    { name: 'Taro@Example.COM', value: 'Taro@Example.COM' },
    { name: '254 文字のアドレス', value: addressOf(254) },
  ])('$name で作れ、value で読める', ({ value }) => {
    expect(ContactEmail.of(value).value).toBe(value);
  });

  it.each([
    { name: 'taro', value: 'taro' },
    { name: 'taro@localhost', value: 'taro@localhost' },
    { name: '先頭に空白のあるアドレス', value: ' taro@example.com' },
    { name: '255 文字のアドレス', value: addressOf(255) },
  ])('$name では作れない', ({ value }) => {
    expect(() => ContactEmail.of(value)).toThrow(RangeError);
  });

  it('断るときの誤りの文に、アドレスを入れない', () => {
    let message = '';
    try {
      ContactEmail.of('taro@localhost');
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).not.toBe('');
    expect(message).not.toContain('taro@localhost');
  });

  it('同じ値なら equals で等しく、違う値なら等しくない', () => {
    expect(ContactEmail.of('taro@example.com').equals(ContactEmail.of('taro@example.com'))).toBe(true);
    expect(ContactEmail.of('taro@example.com').equals(ContactEmail.of('jiro@example.com'))).toBe(false);
  });
});

describe('ID', () => {
  it('商品 ID は 1 文字以上の文字列で作れ、実行時は渡した文字列のまま', () => {
    const productId = ProductId.of('p-1');
    expect(typeof productId).toBe('string');
    expect(productId).toBe('p-1');
  });

  it('商品 ID は空の文字列では作れない', () => {
    expect(() => ProductId.of('')).toThrow(RangeError);
  });

  it('注文 ID は、渡した文字列に印を付けるだけ', () => {
    expect(OrderId.of('o-1')).toBe('o-1');
  });
});

describe('状態の隠し方', () => {
  // インスタンスは it の中で作る (表を作る時点で作ると、1 つのクラスの of が投げただけでファイルのテストがすべて走らない)
  it.each([
    { name: '数量', make: () => Quantity.of(1) },
    { name: '金額', make: () => Amount.of(1) },
    { name: '税率', make: () => TaxRate.of(8) },
    { name: '連絡先メールアドレス', make: () => ContactEmail.of('taro@example.com') },
  ])('$name のインスタンスは、列挙できる自分のプロパティを持たない', ({ make }) => {
    expect(Object.keys(make())).toEqual([]);
  });
});

describe('仕様との境目', () => {
  const numbers = [0, 1, 2, 1.5, -1, 1000, largestSafeInteger, largestSafeInteger + 1];

  it('数量が仕様のスキーマと食い違うのは 0 だけで、数量の側が通す', () => {
    expect(judgedDifferently(componentSchema(spec, 'Quantity'), numbers, Quantity.of)).toEqual([{ value: 0, spec: false }]);
  });

  it('金額・税率・商品 ID は、仕様のスキーマと同じ値を通し、同じ値を断る', () => {
    const taxRate = (componentSchema(spec, 'OrderLine').properties as { taxRate?: { enum?: number[] } } | undefined)?.taxRate;
    if (taxRate?.enum === undefined) throw new Error('仕様の注文明細の taxRate に enum が無い');
    expect(judgedDifferently(componentSchema(spec, 'Amount'), numbers, Amount.of)).toEqual([]);
    // 値オブジェクトが通す 8 と 10 も手で入れる (仕様の enum から値が消えて、仕様より広くなったことを見るため)
    expect(judgedDifferently(taxRate, [...new Set([...taxRate.enum, 8, 10, 0, 5, 9, 8.5, 100])], TaxRate.of)).toEqual([]);
    expect(judgedDifferently(componentSchema(spec, 'ProductId'), ['p-1', '', 'p'.repeat(300)], ProductId.of)).toEqual([]);
  });

  it('連絡先メールアドレスは、仕様のスキーマと同じアドレスを通し、同じアドレスを断る', () => {
    expect(judgedDifferently(componentSchema(spec, 'ContactEmail'), emailForms, ContactEmail.of)).toEqual([]);
  });
});
