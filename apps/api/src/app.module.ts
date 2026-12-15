import { Module } from '@nestjs/common';
import { CasesApiModule } from './cases/cases-api.module.js';

@Module({
  imports: [CasesApiModule],
})
export class AppModule {}
