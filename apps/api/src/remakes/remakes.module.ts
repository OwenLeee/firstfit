import { Module } from '@nestjs/common';
import { CasesModule } from '../cases/cases.module.js';
import { RemakesController } from './remakes.controller.js';
import { RemakesService } from './remakes.service.js';

/** Shipping a case, logging a remake on it and the lab's decision. */
@Module({
  imports: [CasesModule],
  controllers: [RemakesController],
  providers: [RemakesService],
})
export class RemakesModule {}
