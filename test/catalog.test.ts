/*
 * 起動のときに入れる受け入れ条件の前提の商品と在庫 (app/infrastructure/catalog.ts) を確かめる。
 * 値は文書 (docs/requirements/stories.md の前提の表と docs/getting-started.md の例の商品 ID の表) の写しなので、片方だけを直すと、
 * 起動したアプリと、仕様の例・Bruno のリクエスト・受け入れ条件が、別の商品を指すようになる。
 * 入れる関数が、在庫と価格の積の和が 2 の 53 乗以上の登録を断ることも確かめる。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Amount } from '../app/domain/amount.ts';
import { ProductId } from '../app/domain/ids.ts';
import { Product } from '../app/domain/product.ts';
import { Quantity } from '../app/domain/quantity.ts';
import { TaxRate } from '../app/domain/tax-rate.ts';
import { acceptancePreconditions, type CatalogEntry, registerCatalog } from '../app/infrastructure/catalog.ts';
import { MemoryInventoryRepository, MemoryProductRepository } from '../app/infrastructure/memory-repositories.ts';
import { rows } from './support/markdown.ts';

function read(path: string): string {
  return readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), 'utf8');
}

describe('受け入れ条件の前提の商品と在庫', () => {
  it('商品名・価格・税率・在庫が、受け入れ条件の前提の表と同じ', () => {
    // 「| りんご | 1,080 円 | 8% (軽減税率) | 10 |」の行。表が無いときと、形の合わない行があるときは落とす (黙って抜けると、行を足しても通るため)
    const problems: string[] = [];
    const premises = rows(
      read('docs/requirements/stories.md'),
      '| 商品 | 価格 | 税率 | 在庫 |',
      /^\| (\S+) \| ([\d,]+) 円 \| (\d+)% [^|]*\| (\d+) \|$/,
      (match) => [match[1], Number(match[2].replaceAll(',', '')), Number(match[3]), Number(match[4])],
      problems,
    );
    expect(problems).toEqual([]);
    expect(acceptancePreconditions.map(({ product, quantity }) => [product.name, product.price.value, product.taxRate.value, quantity.value])).toEqual(premises);
  });

  it('商品 ID が、始めるための手順の例の商品 ID の表と同じ', () => {
    // 「| りんご | `01a0f4c2-…` |」の行。表の「登録されていない商品」の行は、前提の商品に無いので比べない
    const problems: string[] = [];
    const ids = new Map(rows(read('docs/getting-started.md'), '| 商品 | 商品 ID |', /^\| (\S+) \| `([^`]+)` \|$/, (match) => [match[1], match[2]] as const, problems));
    expect(problems).toEqual([]);
    for (const { product } of acceptancePreconditions) {
      expect(product.productId, product.name).toBe(ids.get(product.name));
    }
  });
});

describe('商品と在庫を入れる関数', () => {
  function entry(productId: string, price: number, quantity: number): CatalogEntry {
    return { product: Product.of(ProductId.of(productId), productId, Amount.of(price), TaxRate.of(10)), quantity: Quantity.of(quantity) };
  }

  it('商品と、その在庫を入れる', async () => {
    const products = new MemoryProductRepository();
    const inventories = new MemoryInventoryRepository();
    await registerCatalog(acceptancePreconditions, products, inventories);
    for (const { product, quantity } of acceptancePreconditions) {
      expect(await products.findById(product.productId)).toBe(product);
      expect((await inventories.findByProductId(product.productId))?.quantity.value).toBe(quantity.value);
    }
  });

  it('在庫と価格の積の和が 2 の 53 乗 - 1 なら入れ、2 の 53 乗なら RangeError を投げて何も入れない', async () => {
    const fits = [entry('p-1', 1, 2 ** 53 - 2), entry('p-2', 1, 1)];
    const fitsProducts = new MemoryProductRepository();
    await registerCatalog(fits, fitsProducts, new MemoryInventoryRepository());
    expect(await fitsProducts.findById(ProductId.of('p-2'))).toBeDefined();

    // 商品ごとの積は 2 の 52 乗で、2 の 53 乗より小さい。和で超える
    const overflows = [entry('p-1', 2 ** 30, 2 ** 22), entry('p-2', 2 ** 30, 2 ** 22)];
    const products = new MemoryProductRepository();
    const inventories = new MemoryInventoryRepository();
    await expect(registerCatalog(overflows, products, inventories)).rejects.toThrow(RangeError);
    expect(await products.findById(ProductId.of('p-1'))).toBeUndefined();
    expect(await inventories.findByProductId(ProductId.of('p-1'))).toBeUndefined();
  });
});
