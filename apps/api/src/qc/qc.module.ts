import { Module } from '@nestjs/common';
import { CasesModule } from '../cases/cases.module.js';
import { DecisionsModule } from '../decisions/decisions.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { EngineClient } from './engine.client.js';
import { QcDecider } from './qc-decider.service.js';
import { QcQueue } from './qc.queue.js';
import { QcWorker } from './qc.worker.js';
import { Sweeper } from './sweeper.js';

@Module({
  imports: [CasesModule, JobsModule, DecisionsModule],
  providers: [EngineClient, QcQueue, QcWorker, QcDecider, Sweeper],
  exports: [QcQueue, QcDecider, EngineClient],
})
export class QcModule {}
