import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '../generated/prisma/client.js';

export type TxClient = Prisma.TransactionClient;

// Each interactive transaction holds one connection for its whole lifetime,
// including time spent waiting on a row lock. 20 allows that many concurrent
// case transitions per process (Postgres default max_connections is 100).
const POOL_MAX = 20;

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor() {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is not set');
    super({ adapter: new PrismaPg({ connectionString, max: POOL_MAX }) });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
