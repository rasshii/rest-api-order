/*
 * 注文 API のアプリを http://127.0.0.1:3906 で起動する。
 * 仕様は、npm run bundle が束ねた dist/openapi.yaml を読む (npm run start は束ねてから起動する)。
 * リポジトリはメモリ上の実装で、受け入れ条件の前提の商品と在庫を入れてから起動する。止めると、受け付けた注文と減った在庫は消える。
 * ログは標準出力へ出す。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { buildApp } from './app.ts';
import { OrderId } from './domain/ids.ts';
import { acceptancePreconditions, registerCatalog } from './infrastructure/catalog.ts';
import { MemoryInventoryRepository, MemoryOrderRepository, MemoryProductRepository } from './infrastructure/memory-repositories.ts';
import { SerialTransactionBoundary } from './infrastructure/serial-transaction-boundary.ts';

const port = 3906;
const spec = fileURLToPath(new URL('../dist/openapi.yaml', import.meta.url));

const products = new MemoryProductRepository();
const inventories = new MemoryInventoryRepository();
await registerCatalog(acceptancePreconditions, products, inventories);

const app = await buildApp(
  parse(readFileSync(spec, 'utf8')),
  {
    orders: new MemoryOrderRepository(),
    products,
    inventories,
    transaction: new SerialTransactionBoundary(),
    now: () => new Date(),
    generateOrderId: OrderId.generate,
  },
  { logStream: process.stdout },
);
await app.listen({ host: '127.0.0.1', port });
console.log(`注文 API を http://127.0.0.1:${port} で起動しました`);
