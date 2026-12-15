import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { CasesModule } from './cases/cases.module.js';
import { QcModule } from './qc/qc.module.js';

@Module({
  imports: [CasesModule, QcModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
