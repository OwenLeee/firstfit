import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { CaseTransitionsService } from '../cases/case-transitions.service.js';
import type { Roi } from '../cases/case-transitions.service.js';
import { runFiles } from '../cases/run-files.js';
import { DEFAULT_THRESHOLD_MM } from '../config.js';
import type { DecisionDraftDto } from '../decisions/dto.js';
import { hashToken } from '../decisions/magic-link.js';
import {
  type OptionKey,
  optionLabel,
  withOptionLabels,
} from '../decisions/option-labels.js';
import type { Decision } from '../generated/prisma/client.js';
import {
  CaseStatus,
  DecidedBy,
  DecisionChoice,
  DecisionStatus,
  GuaranteeStatus,
  QcFindingType,
} from '../generated/prisma/enums.js';
import { PrismaService, type TxClient } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import type { DentistDecisionRequestDto, DentistViewDto } from './dto.js';

export const LINK_NOT_VALID = 'This link is not valid.';
export const LINK_EXPIRED = 'This link has expired. The lab will contact you.';

/** Same body for unknown and rotated tokens: no hint whether a case exists. */
const notValid = () =>
  new HttpException({ message: LINK_NOT_VALID }, HttpStatus.NOT_FOUND);
const CHOICE_OPTION: Record<DecisionChoice, OptionKey> = {
  [DecisionChoice.RESCAN]: 'rescan',
  [DecisionChoice.PROCEED]: 'proceed',
  [DecisionChoice.CALL_ME]: 'call_me',
};

/**
 * 410 for an expired link. A dentist who already answered is told what was
 * recorded (in the option's label), not that the lab will call.
 */
function expired(d: Decision): HttpException {
  let message = LINK_EXPIRED;
  const choice = d.choice;
  if (d.status === DecisionStatus.DECIDED && choice) {
    const label = optionLabel(CHOICE_OPTION[choice]);
    message = `This link has expired. Your answer was recorded: ${label}.`;
  }
  return new HttpException({ message }, HttpStatus.GONE);
}

/** 409 whose body is the page with the choice already recorded. */
class AlreadyDecided extends HttpException {
  constructor(view: DentistViewDto) {
    super(view, HttpStatus.CONFLICT);
  }
}

const TARGET: Record<DecisionChoice, CaseStatus> = {
  [DecisionChoice.RESCAN]: CaseStatus.ON_HOLD,
  [DecisionChoice.PROCEED]: CaseStatus.READY_FOR_DESIGN,
  [DecisionChoice.CALL_ME]: CaseStatus.FOLLOW_UP,
};

const ACTOR: Record<DecidedBy, string> = {
  [DecidedBy.DENTIST]: 'dentist',
  [DecidedBy.ASSISTANT]: 'assistant',
};

const isExpired = (d: Decision, now: Date) =>
  d.status === DecisionStatus.EXPIRED ||
  d.tokenExpiresAt === null ||
  d.tokenExpiresAt < now;

const isOneOf = <T extends string>(
  values: Record<string, T>,
  v: unknown,
): v is T => Object.values<unknown>(values).includes(v);

const OPTION_KEY: Record<DecisionChoice, string> = {
  [DecisionChoice.RESCAN]: 'rescan',
  [DecisionChoice.PROCEED]: 'proceed',
  [DecisionChoice.CALL_ME]: 'call_me',
};

/** Whether the message sent for the decision offered this choice. */
function offered(d: Decision, choice: DecisionChoice): boolean {
  const options = (d.finalMessage as { options?: unknown } | null)?.options;
  return (
    Array.isArray(options) &&
    options.some(
      (o) => (o as { key?: unknown } | null)?.key === OPTION_KEY[choice],
    )
  );
}

/** The decision body, checked by hand (the API has no global validation pipe). */
function parseDecision(raw: unknown): DentistDecisionRequestDto {
  const b = (raw ?? {}) as Partial<Record<string, unknown>>;
  if (!isOneOf(DecisionChoice, b.choice) || !isOneOf(DecidedBy, b.decidedBy)) {
    throw new BadRequestException(
      'choice must be RESCAN, PROCEED or CALL_ME and decidedBy DENTIST or ASSISTANT',
    );
  }
  return { choice: b.choice, decidedBy: b.decidedBy };
}

/**
 * The public side of a decision request, reached only by its magic link. A
 * token resolves to exactly one decision; nothing else of the case or the lab
 * is read into the response.
 */
@Injectable()
export class DentistService {
  // Injected explicitly: scripts run under tsx, without decorator metadata.
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CaseTransitionsService)
    private readonly transitions: CaseTransitionsService,
    @Inject(StorageService) private readonly storage: StorageService,
  ) {}

  /** The decision behind a token: 404 if unknown or rotated away. */
  private async byToken(token: string): Promise<Decision> {
    const d = await this.prisma.decision.findUnique({
      where: { tokenHash: hashToken(token) },
    });
    if (!d) throw notValid();
    return d;
  }

  async view(token: string): Promise<DentistViewDto> {
    const d = await this.byToken(token);
    if (isExpired(d, new Date())) throw expired(d);
    return this.toView(this.prisma, d);
  }

  /**
   * Records the dentist's choice. Everything is decided under the case lock:
   * expiry first (410, whether or not it was decided), then a decision that
   * is no longer SENT (409 with the recorded choice), so a double tap, two
   * tabs or a concurrent expiry sweep record exactly one outcome.
   */
  async decide(token: string, raw: unknown): Promise<DentistViewDto> {
    const seen = await this.byToken(token);
    const req = parseDecision(raw);
    const now = new Date();
    try {
      await this.transitions.transitionWith(
        seen.caseId,
        ACTOR[req.decidedBy],
        async (tx) => {
          const d = await tx.decision.findUnique({ where: { id: seen.id } });
          // Rotated between the first read and the lock.
          if (!d || d.tokenHash !== seen.tokenHash) throw notValid();
          if (isExpired(d, now)) throw expired(d);
          if (d.status !== DecisionStatus.SENT) {
            throw new AlreadyDecided(await this.toView(tx, d));
          }
          if (!offered(d, req.choice)) {
            throw new BadRequestException(
              'choice must be one of the options in the message',
            );
          }
          return {
            to: TARGET[req.choice],
            payload: {
              decision_id: d.id,
              choice: req.choice,
              decided_by: req.decidedBy,
            },
            apply: async (t) => {
              const { count } = await t.decision.updateMany({
                where: { id: d.id, status: DecisionStatus.SENT },
                data: {
                  status: DecisionStatus.DECIDED,
                  choice: req.choice,
                  decidedBy: req.decidedBy,
                  decidedAt: now,
                  tokenConsumedAt: now,
                },
              });
              if (count === 0) {
                throw new HttpException(
                  'The decision was already recorded',
                  HttpStatus.CONFLICT,
                );
              }
              await t.case.update({
                where: { id: d.caseId },
                data: {
                  decidedAt: now,
                  ...(req.choice === DecisionChoice.PROCEED && {
                    guaranteeStatus: GuaranteeStatus.EXCLUDED,
                    guaranteeExcludedFindingId: await clearanceFindingId(
                      t,
                      d.qcRunId,
                    ),
                  }),
                },
              });
            },
          };
        },
      );
    } catch (err) {
      // An illegal transition or the guard: show what was recorded instead.
      if (
        err instanceof HttpException &&
        err.getStatus() === HttpStatus.CONFLICT &&
        !(err instanceof AlreadyDecided)
      ) {
        const d = await this.prisma.decision.findUniqueOrThrow({
          where: { id: seen.id },
        });
        throw new AlreadyDecided(await this.toView(this.prisma, d));
      }
      throw err;
    }
    const decided = await this.prisma.decision.findUniqueOrThrow({
      where: { id: seen.id },
    });
    return this.toView(this.prisma, decided);
  }

  /**
   * The page for one decision. Heatmap, pin, minimum and threshold come from
   * the run the dentist was asked about, not the case's newest run.
   */
  private async toView(
    db: Pick<TxClient, 'case' | 'qcRun' | 'caseFile' | 'caseEvent'>,
    d: Decision,
  ): Promise<DentistViewDto> {
    const c = await db.case.findUniqueOrThrow({
      where: { id: d.caseId },
      select: {
        toothFdi: true,
        roi: true,
        thresholdMm: true,
        doctor: { select: { displayName: true } },
        lab: { select: { name: true } },
      },
    });
    const decision =
      d.choice && d.decidedBy && d.decidedAt
        ? {
            choice: d.choice,
            label: optionLabel(CHOICE_OPTION[d.choice]),
            decidedBy: d.decidedBy,
            decidedAt: d.decidedAt.toISOString(),
          }
        : null;
    const base = {
      caseRef: d.caseId.slice(0, 8),
      toothFdi: c.toothFdi,
      doctorName: c.doctor.displayName,
      labName: c.lab.name,
      expiresAt: d.tokenExpiresAt!.toISOString(),
    };
    if (decision) {
      // The scan the dentist was asked about is superseded: show nothing of it.
      const outcome = await rescanOutcome(db, d);
      if (outcome === 'passed') return { ...base, state: 'resolved', decision };
      // Also once the lab sends the new decision: that has its own link.
      if (outcome === 'received') {
        return { ...base, state: 'rescan_received', decision };
      }
    }
    const run = await db.qcRun.findUniqueOrThrow({
      where: { id: d.qcRunId },
      include: {
        findings: { where: { type: QcFindingType.CLEARANCE }, take: 1 },
      },
    });
    const fileIds = [run.heatmapFileId, run.opposingFileId].filter(
      (x): x is string => x !== null,
    );
    const files = await db.caseFile.findMany({
      where: { caseId: d.caseId, id: { in: fileIds } },
      select: { id: true, kind: true, storageKey: true },
    });
    const meshes = await runFiles(this.storage, files, run);
    const threshold =
      run.findings[0]?.thresholdMm ?? c.thresholdMm ?? DEFAULT_THRESHOLD_MM;
    return {
      ...base,
      message: withOptionLabels(d.finalMessage as unknown as DecisionDraftDto),
      roi: c.roi as unknown as Roi,
      decision,
      heatmapUrl: meshes.heatmapUrl,
      opposingUrl: meshes.opposingUrl,
      minPoint: meshes.minPoint,
      minClearanceMm: run.minClearanceMm,
      thresholdMm: threshold,
      state: d.status === DecisionStatus.DECIDED ? 'decided' : 'awaiting',
    };
  }
}

/**
 * What became of any rescan since the dentist answered: 'passed' when the
 * case has passed the lab's check since, 'received' once a rescan has come in
 * (its QC started after the answer) and has not passed, whether it is still
 * running, waiting in Rx review or was flagged; null before that. This holds
 * for every recorded choice: a call-me or proceed link that a later rescan
 * overtakes must not show its old message either. Read from the event log,
 * so it stays the same when the case moves on (design, shipping, a new
 * decision request). Only a new scan can start QC after an answer, and
 * passing wins over everything else.
 */
async function rescanOutcome(
  db: Pick<TxClient, 'caseEvent'>,
  d: Decision,
): Promise<'passed' | 'received' | null> {
  if (d.status !== DecisionStatus.DECIDED || !d.decidedAt) return null;
  const since = (toStatus: CaseStatus) =>
    db.caseEvent.findFirst({
      where: { caseId: d.caseId, toStatus, createdAt: { gt: d.decidedAt! } },
      select: { id: true },
    });
  if (await since(CaseStatus.QC_PASSED)) return 'passed';
  if (await since(CaseStatus.QC_RUNNING)) return 'received';
  return null;
}

/** The clearance finding of the run the dentist accepted, if it has one. */
async function clearanceFindingId(
  tx: TxClient,
  qcRunId: string,
): Promise<string | null> {
  const f = await tx.qcFinding.findFirst({
    where: { qcRunId, type: QcFindingType.CLEARANCE },
    select: { id: true },
  });
  return f?.id ?? null;
}
