/**
 * Deletes the pg-boss jobs still waiting to run on the API's queues. `make
 * reset` runs it after resetting the database: the reset recreates the app's
 * tables but leaves the `pgboss` schema, so jobs for cases that no longer
 * exist would otherwise run once the API starts.
 *
 * Environment: DATABASE_URL (read from the root .env unless already set).
 * Like the seed, it refuses a database that is not on localhost or 127.0.0.1
 * unless FORCE_SEED=1 is set.
 */
import { existsSync } from 'node:fs';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { clearQueuedJobs } from '../src/reference/reference-data.js';
import { requireLocalDatabase } from './local-database.js';

const rootEnv = new URL('../../../.env', import.meta.url);
// loadEnvFile keeps variables that are already set, so exported overrides win.
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

requireLocalDatabase({
  action: 'clear jobs',
  target: 'clear the jobs on this database',
  why: 'This deletes every job still waiting to run.',
});
const prisma = new PrismaService();
try {
  await clearQueuedJobs(prisma);
  console.log('cleared queued jobs');
} finally {
  await prisma.$disconnect();
}
