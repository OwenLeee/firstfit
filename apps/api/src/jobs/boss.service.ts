import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PgBoss, type SendOptions } from 'pg-boss';
import { config } from '../config.js';
import { QUEUES, type QueueName } from './queues.js';

export const JOB_RETRY_LIMIT = 2;
export const JOB_RETRY_DELAY_SEC = 5;
/** The sweep runs every minute. */
export const SWEEP_CRON = '* * * * *';

/** Owns the process's single pg-boss instance and creates every queue. */
@Injectable()
export class BossService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BossService.name);
  readonly boss: PgBoss;

  constructor() {
    this.boss = new PgBoss(config.databaseUrl);
    this.boss.on('error', (err) => this.logger.error(err));
  }

  async onModuleInit(): Promise<void> {
    await this.boss.start();
    for (const name of Object.values(QUEUES)) {
      await this.boss.createQueue(name, {
        retryLimit: JOB_RETRY_LIMIT,
        retryDelay: JOB_RETRY_DELAY_SEC,
      });
    }
    await this.boss.schedule(QUEUES.sweep, SWEEP_CRON);
  }

  async onModuleDestroy(): Promise<void> {
    await this.boss.stop();
  }

  send(
    name: QueueName,
    data: object,
    options?: SendOptions,
  ): Promise<string | null> {
    return this.boss.send(name, data, options);
  }
}
