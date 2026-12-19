import { existsSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { APP_OPTIONS } from './app-options.js';
import { AppModule } from './app.module.js';

// Local development reads the repo-root .env; deployments set env vars directly.
const rootEnv = new URL('../../../.env', import.meta.url);
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

async function bootstrap() {
  const app = await NestFactory.create(AppModule, APP_OPTIONS);
  // On SIGTERM/SIGINT: end the event streams, stop pg-boss (letting active
  // jobs finish), close the HTTP server, then disconnect Prisma.
  app.enableShutdownHooks();
  // Loopback by default: there is no auth yet. Set HOST to expose it.
  await app.listen(process.env.PORT ?? 3000, process.env.HOST ?? '127.0.0.1');
}
await bootstrap();
