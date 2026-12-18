import { Module } from '@nestjs/common';
import { CasesModule } from '../cases/cases.module.js';
import { StorageService } from '../storage/storage.service.js';
import { DentistController } from './dentist.controller.js';
import { DentistService } from './dentist.service.js';

/** The public decision page behind a dentist's magic link. Exposes nothing else. */
@Module({
  imports: [CasesModule],
  controllers: [DentistController],
  providers: [DentistService, StorageService],
})
export class DentistModule {}
