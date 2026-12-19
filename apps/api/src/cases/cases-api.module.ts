import { Module } from '@nestjs/common';
import { QcModule } from '../qc/qc.module.js';
import { StorageService } from '../storage/storage.service.js';
import { CasesController } from './cases.controller.js';
import { CasesModule } from './cases.module.js';
import { CasesService } from './cases.service.js';

/**
 * HTTP API for lab cases. Separate from CasesModule because retry needs
 * QcQueue, and QcModule itself depends on CasesModule.
 */
@Module({
  imports: [CasesModule, QcModule],
  controllers: [CasesController],
  providers: [CasesService, StorageService],
  exports: [CasesService],
})
export class CasesApiModule {}
