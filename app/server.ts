/*
 * 注文 API のアプリを http://127.0.0.1:3906 で起動する。
 * 仕様は、npm run bundle が束ねた dist/openapi.yaml を読む (npm run start は束ねてから起動する)。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { buildApp } from './app.ts';

const port = 3906;
const spec = fileURLToPath(new URL('../dist/openapi.yaml', import.meta.url));

const app = await buildApp(parse(readFileSync(spec, 'utf8')));
await app.listen({ host: '127.0.0.1', port });
console.log(`注文 API を http://127.0.0.1:${port} で起動しました`);
