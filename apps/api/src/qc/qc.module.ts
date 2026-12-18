import { Module } from '@nestjs/common';
import { CasesModule } from '../cases/cases.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { EngineClient } from './engine.client.js';
import { QcDecider } from './qc-decider.service.js';
import { QcQueue } from './qc.queue.js';
import { QcWorker } from './qc.worker.js';
import { Sweeper } from './sweeper.js';

@Module({
  imports: [CasesModule, JobsModule],
  providers: [EngineClient, QcQueue, QcWorker, QcDecider, Sweeper],
  exports: [QcQueue, QcDecider],
})
export class QcModule {}
