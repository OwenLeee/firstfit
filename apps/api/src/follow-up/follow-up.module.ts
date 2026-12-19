import { Module } from '@nestjs/common';
import { CasesModule } from '../cases/cases.module.js';
import { FollowUpController } from './follow-up.controller.js';
import { FollowUpService } from './follow-up.service.js';

/** The lab's record of what was agreed on a follow-up call. */
@Module({
  imports: [CasesModule],
  controllers: [FollowUpController],
  providers: [FollowUpService],
})
export class FollowUpModule {}
