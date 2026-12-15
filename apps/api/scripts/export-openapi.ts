/**
 * Writes the API's OpenAPI document to packages/contracts/openapi/api.json.
 *
 * Preview mode builds the module graph without instantiating providers, so no
 * database, queue or object store is needed. Usage: tsx scripts/export-openapi.ts [out]
 */
import { writeFileSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from '../src/app.module.js';

const out =
  process.argv[2] ??
  new URL('../../../packages/contracts/openapi/api.json', import.meta.url)
    .pathname;

const app = await NestFactory.create(AppModule, {
  preview: true,
  logger: false,
});
const document = SwaggerModule.createDocument(
  app,
  new DocumentBuilder().setTitle('FirstFit API').setVersion('0.1.0').build(),
);
writeFileSync(out, `${JSON.stringify(document, null, 2)}\n`);
await app.close();
