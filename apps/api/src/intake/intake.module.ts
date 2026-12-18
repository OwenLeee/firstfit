import { Module } from '@nestjs/common';
import { CasesModule } from '../cases/cases.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { QcModule } from '../qc/qc.module.js';
import { StorageService } from '../storage/storage.service.js';
import { IntakeController } from './intake.controller.js';
import { IntakeWorker } from './intake.worker.js';

/** The portal intake simulator and the job that turns a submission into a case. */
@Module({
  imports: [CasesModule, JobsModule, QcModule],
  controllers: [IntakeController],
  providers: [IntakeWorker, StorageService],
})
export class IntakeModule {}
