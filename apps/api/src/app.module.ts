import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { CasesModule } from './cases/cases.module.js';

@Module({
  imports: [CasesModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
