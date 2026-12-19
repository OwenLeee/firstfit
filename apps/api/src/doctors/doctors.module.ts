import { Module } from '@nestjs/common';
import { CasesApiModule } from '../cases/cases-api.module.js';
import { CasesModule } from '../cases/cases.module.js';
import { DoctorsController } from './doctors.controller.js';
import { DoctorsService } from './doctors.service.js';

/** The dentist list and per-dentist figures. */
@Module({
  imports: [CasesModule, CasesApiModule],
  controllers: [DoctorsController],
  providers: [DoctorsService],
})
export class DoctorsModule {}
