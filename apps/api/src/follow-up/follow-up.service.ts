import {
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import {
  CaseTransitionsService,
  IllegalTransitionError,
} from '../cases/case-transitions.service.js';
import {
  CaseStatus,
  DecisionChoice,
  DecisionStatus,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { excludeGuaranteeForProceed } from '../qc/guarantee.js';
import type {
  FollowUpOutcome,
  FollowUpRequestDto,
  FollowUpResultDto,
} from './parse.js';

const TARGET: Record<FollowUpOutcome, CaseStatus> = {
  RESCAN: CaseStatus.ON_HOLD,
  PROCEED: CaseStatus.READY_FOR_DESIGN,
};

/** 409 whose body names the status the case has now. */
class NotInFollowUp extends HttpException {
  constructor(status: CaseStatus) {
    super(
      {
        message: 'This case is no longer waiting for a follow-up.',
        status,
      },
      HttpStatus.CONFLICT,
    );
  }
}

/**
 * The lab's record of a follow-up call. A case reaches FOLLOW_UP when the
 * dentist asks for a call or the link runs out unanswered; the lab closes it
 * by recording what was agreed. The decision row stays as the dentist left
 * it: the lab's record is the event.
 */
@Injectable()
export class FollowUpService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CaseTransitionsService)
    private readonly transitions: CaseTransitionsService,
  ) {}

  async record(
    caseId: string,
    req: FollowUpRequestDto,
  ): Promise<FollowUpResultDto> {
    try {
      await this.transitions.transitionWith(
        caseId,
        req.recordedBy,
        async (tx, c) => {
          if (c.status !== CaseStatus.FOLLOW_UP) {
            throw new NotInFollowUp(c.status);
          }
          // The request that brought the case here: answered with Call me,
          // or run out unanswered.
          const d = await tx.decision.findFirst({
            where: {
              caseId,
              OR: [
                {
                  status: DecisionStatus.DECIDED,
                  choice: DecisionChoice.CALL_ME,
                },
                { status: DecisionStatus.EXPIRED },
              ],
            },
            orderBy: { createdAt: 'desc' },
          });
          if (!d) {
            throw new ConflictException(
              'This case has no decision request to follow up.',
            );
          }
          return {
            to: TARGET[req.outcome],
            // No decision_hash: this event sends nothing.
            payload: {
              kind: 'follow_up_resolved',
              outcome: req.outcome,
              note: req.note,
              recorded_by: req.recordedBy,
              decision_id: d.id,
            },
            apply:
              req.outcome === 'PROCEED'
                ? (t) => excludeGuaranteeForProceed(t, caseId, d.qcRunId)
                : undefined,
          };
        },
      );
    } catch (err) {
      // An illegal transition under a race: report the status recorded.
      if (err instanceof IllegalTransitionError) {
        const c = await this.prisma.case.findUniqueOrThrow({
          where: { id: caseId },
          select: { status: true },
        });
        throw new NotInFollowUp(c.status);
      }
      throw err;
    }
    return { status: TARGET[req.outcome] };
  }
}
