import { Module } from '@nestjs/common';
import { CasesModule } from '../cases/cases.module.js';
import { EngineClient } from './engine.client.js';
import { QcQueue } from './qc.queue.js';
import { QcWorker } from './qc.worker.js';

@Module({
  imports: [CasesModule],
  providers: [EngineClient, QcQueue, QcWorker],
  exports: [QcQueue],
})
export class QcModule {}
