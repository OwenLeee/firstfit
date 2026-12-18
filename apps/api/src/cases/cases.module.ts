import { Module } from '@nestjs/common';
import { EventsModule } from '../events/events.module.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CaseTransitionsService } from './case-transitions.service.js';

@Module({
  imports: [EventsModule],
  providers: [PrismaService, CaseTransitionsService],
  exports: [PrismaService, CaseTransitionsService],
})
export class CasesModule {}
