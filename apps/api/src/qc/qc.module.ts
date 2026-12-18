import { Module } from '@nestjs/common';
import { CasesModule } from '../cases/cases.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { DECISION_ROUTER, NoopDecisionRouter } from './decision-router.js';
import { EngineClient } from './engine.client.js';
import { QcDecider } from './qc-decider.service.js';
import { QcQueue } from './qc.queue.js';
import { QcWorker } from './qc.worker.js';
import { Sweeper } from './sweeper.js';

@Module({
  imports: [CasesModule, JobsModule],
  providers: [
    EngineClient,
    QcQueue,
    QcWorker,
    QcDecider,
    Sweeper,
    { provide: DECISION_ROUTER, useClass: NoopDecisionRouter },
  ],
  exports: [QcQueue, QcDecider, EngineClient],
})
export class QcModule {}
