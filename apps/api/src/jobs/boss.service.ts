import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PgBoss, type QueuePolicy, type SendOptions } from 'pg-boss';
import { config } from '../config.js';
import { QUEUES, type QueueName } from './queues.js';

export const JOB_RETRY_LIMIT = 2;
export const JOB_RETRY_DELAY_SEC = 5;
/** The sweep runs every minute. */
export const SWEEP_CRON = '* * * * *';

/**
 * Queues that need more than pg-boss's standard policy. `exclusive` allows one
 * waiting-or-running job per singletonKey (a retry keeps its slot); once that
 * job has finished, the same key can be sent again.
 */
const QUEUE_POLICIES: Partial<Record<QueueName, QueuePolicy>> = {
  // One draft job per decision: the sweep re-sending while the worker is
  // down, or a redraft, never queues a second one.
  [QUEUES.messageDraft]: 'exclusive',
};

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
      const policy = QUEUE_POLICIES[name] ?? 'standard';
      const existing = await this.boss.getQueue(name);
      if (existing && existing.policy !== policy) {
        // pg-boss fixes a queue's policy when it is created, so a queue made
        // before its policy changed is made again. Its waiting jobs go with
        // it; the sweep re-sends what they were for.
        this.logger.warn(
          `recreating queue ${name}: policy ${existing.policy} -> ${policy}`,
        );
        await this.boss.deleteQueue(name);
      }
      await this.boss.createQueue(name, {
        policy,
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
