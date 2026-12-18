import { Module } from '@nestjs/common';
import { EventsModule } from '../events/events.module.js';
import { CasesModule } from '../cases/cases.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { QcModule } from '../qc/qc.module.js';
import { RxController } from './rx.controller.js';
import { RxWorker } from './rx.worker.js';

/** Rx extraction job and the technician's material confirmation. */
@Module({
  imports: [CasesModule, JobsModule, QcModule, EventsModule],
  controllers: [RxController],
  providers: [RxWorker],
})
export class RxModule {}
