import { Module } from '@nestjs/common';
import { CasesApiModule } from './cases/cases-api.module.js';
import { RxModule } from './rx/rx.module.js';

@Module({
  imports: [CasesApiModule, RxModule],
})
export class AppModule {}
