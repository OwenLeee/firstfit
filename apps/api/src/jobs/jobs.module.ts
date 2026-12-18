import { Module } from '@nestjs/common';
import { BossService } from './boss.service.js';

/** Shares one pg-boss instance between every producer and worker. */
@Module({
  providers: [BossService],
  exports: [BossService],
})
export class JobsModule {}
