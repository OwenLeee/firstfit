import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import type { TestProject } from 'vitest/node';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resetToReferenceDoctors } from './reference-only.js';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrlTest: string;
  }
}

/**
 * Applies all migrations to the test database once per run, then clears
 * what an interrupted earlier run may have left (case data and the
 * synthetic history's doctors).
 */
export default async function setup(project: TestProject): Promise<void> {
  const rootEnv = new URL('../../../.env', import.meta.url);
  if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

  const url = process.env.DATABASE_URL_TEST;
  if (!url) {
    throw new Error(
      'DATABASE_URL_TEST is not set. Export it or copy .env.example to .env at the repo root.',
    );
  }

  const dbName = new URL(url).pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    throw new Error(
      `Refusing to run: DATABASE_URL_TEST database "${dbName}" must end in "_test" (tests truncate tables).`,
    );
  }

  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = url;
  const prisma = new PrismaService();
  try {
    await resetToReferenceDoctors(prisma);
  } finally {
    await prisma.$disconnect();
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
  project.provide('databaseUrlTest', url);
}
