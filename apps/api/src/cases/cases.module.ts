import { Module } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { CaseTransitionsService } from './case-transitions.service.js';

@Module({
  providers: [PrismaService, CaseTransitionsService],
  exports: [PrismaService, CaseTransitionsService],
})
export class CasesModule {}
