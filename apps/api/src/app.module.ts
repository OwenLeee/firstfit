import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { CasesApiModule } from './cases/cases-api.module.js';

@Module({
  imports: [CasesApiModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
