import { Amount } from '../domain/amount.ts';
import { ProductId } from '../domain/ids.ts';
import { Inventory } from '../domain/inventory.ts';
import { Product } from '../domain/product.ts';
import { Quantity } from '../domain/quantity.ts';
import { TaxRate } from '../domain/tax-rate.ts';
import type { MemoryInventoryRepository, MemoryProductRepository } from './memory-repositories.ts';

/** 前もって登録する商品と、その在庫の数量。 */
export type CatalogEntry = { readonly product: Product; readonly quantity: Quantity };

/**
 * 受け入れ条件の前提の商品と在庫 (docs/requirements/stories.md の「受け入れ条件の前提」の表)。
 * 商品 ID は docs/getting-started.md の「例の商品 ID」の表のもので、仕様の例と Bruno のリクエストが指す。
 */
export const acceptancePreconditions: readonly CatalogEntry[] = [
  {
    product: Product.of(ProductId.of('01a0f4c2-c400-7a11-8b52-3c9d0e1f2a34'), 'りんご', Amount.of(1080), TaxRate.of(8)),
    quantity: Quantity.of(10),
  },
  {
    product: Product.of(ProductId.of('01a0f4c2-c7e8-7b22-a963-4dae1f203b45'), '保存容器', Amount.of(1650), TaxRate.of(10)),
    quantity: Quantity.of(3),
  },
];

/**
 * 商品と在庫をメモリ上のリポジトリに入れる。入れる前に、在庫と価格の積の和が 2 の 53 乗より小さいことを確かめ、
 * そうでなければ RangeError を投げて何も入れない。
 * 1 周目は在庫が注文で減るだけで、注文するは引き当てが成り立った後に合計を求めるので、1 つの注文の合計は、この和を超えない。
 * 和が 2 の 53 乗より小さければ、合計が金額で表せない注文は届かない。積と和は 2 の 53 乗を超えうるので、BigInt で求める。
 */
export async function registerCatalog(
  entries: readonly CatalogEntry[],
  products: MemoryProductRepository,
  inventories: MemoryInventoryRepository,
): Promise<void> {
  const sum = entries.reduce((total, { product, quantity }) => total + BigInt(product.price.value) * BigInt(quantity.value), 0n);
  if (sum >= 2n ** 53n) {
    throw new RangeError(`在庫と価格の積の和は 2 の 53 乗より小さくする: ${sum}`);
  }
  for (const { product, quantity } of entries) {
    await products.save(product);
    await inventories.save(Inventory.of(product.productId, quantity));
  }
}
