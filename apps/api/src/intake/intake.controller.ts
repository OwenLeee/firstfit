import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Post,
} from '@nestjs/common';
import {
  ApiBody,
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { CaseStatus, IntakeKind } from '../generated/prisma/enums.js';
import type { Prisma } from '../generated/prisma/client.js';
import { BossService } from '../jobs/boss.service.js';
import { QUEUES } from '../jobs/queues.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  isScenarioKey,
  RESCAN_MESH_PREFIX,
  SCENARIOS,
  type ScenarioKey,
} from './scenarios.js';

const SCENARIO_KEYS = Object.keys(SCENARIOS);

export class SimulateIntakeDto {
  @ApiProperty({ type: String, enum: SCENARIO_KEYS })
  scenario: ScenarioKey;
}

export class SimulateRescanDto {
  @ApiProperty({ type: String, format: 'uuid' })
  caseId: string;
}

export class IntakeAcceptedDto {
  @ApiProperty({ type: String, format: 'uuid' })
  submissionId: string;
}

export class ScenarioDto {
  @ApiProperty({ type: String, enum: SCENARIO_KEYS })
  key: ScenarioKey;

  @ApiProperty({ type: String })
  label: string;

  @ApiProperty({ type: String })
  doctorName: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Stands in for the dentist portal: records a submission and queues its processing. */
@ApiTags('intake')
@Controller('intake')
export class IntakeController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly boss: BossService,
  ) {}

  @Get('scenarios')
  @ApiOkResponse({ type: [ScenarioDto] })
  async scenarios(): Promise<ScenarioDto[]> {
    const doctors = await this.prisma.doctor.findMany({
      select: { id: true, displayName: true },
    });
    const names = new Map(doctors.map((d) => [d.id, d.displayName]));
    return (Object.keys(SCENARIOS) as ScenarioKey[]).map((key) => ({
      key,
      label: SCENARIOS[key].label,
      doctorName: names.get(SCENARIOS[key].doctorId) ?? '',
    }));
  }

  @Post('simulate')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiAcceptedResponse({ type: IntakeAcceptedDto })
  @ApiBody({ type: SimulateIntakeDto })
  @ApiBadRequestResponse({ description: 'Unknown scenario' })
  async simulate(@Body() body: SimulateIntakeDto): Promise<IntakeAcceptedDto> {
    const key = (body as unknown as Partial<Record<string, unknown>> | null)
      ?.scenario;
    if (!isScenarioKey(key)) {
      throw new BadRequestException(
        `scenario must be one of ${SCENARIO_KEYS.join(', ')}`,
      );
    }
    const s = SCENARIOS[key];
    const payload = {
      scenario: key,
      doctorId: s.doctorId,
      meshPrefix: s.meshPrefix,
      rxStructured: s.rxStructured,
      rxNotes: s.rxNotes,
    };
    return this.submit(IntakeKind.NEW, null, payload);
  }

  @Post('simulate/rescan')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiAcceptedResponse({ type: IntakeAcceptedDto })
  @ApiBody({ type: SimulateRescanDto })
  @ApiBadRequestResponse({ description: 'caseId is not a uuid' })
  @ApiNotFoundResponse({ description: 'No case with this id' })
  @ApiConflictResponse({
    description: 'The case is no longer waiting for a rescan',
  })
  async rescan(@Body() body: SimulateRescanDto): Promise<IntakeAcceptedDto> {
    const caseId = (body as unknown as Partial<Record<string, unknown>> | null)
      ?.caseId;
    if (typeof caseId !== 'string' || !UUID.test(caseId)) {
      throw new BadRequestException('caseId must be a uuid');
    }
    const c = await this.prisma.case.findUnique({
      where: { id: caseId },
      select: { status: true },
    });
    if (!c) throw new NotFoundException(`No case ${caseId}`);
    if (c.status !== CaseStatus.ON_HOLD) {
      throw new ConflictException(
        'This case is no longer waiting for a rescan.',
      );
    }
    return this.submit(IntakeKind.RESCAN, caseId, {
      meshPrefix: RESCAN_MESH_PREFIX,
    });
  }

  private async submit(
    kind: IntakeKind,
    caseId: string | null,
    payload: Prisma.InputJsonObject,
  ): Promise<IntakeAcceptedDto> {
    const submission = await this.prisma.intakeSubmission.create({
      data: { kind, caseId, rawPayload: payload, scanSubmittedAt: new Date() },
    });
    try {
      await this.boss.send(QUEUES.intake, { submissionId: submission.id });
    } catch (err) {
      // Nothing would ever process it: drop the row and report the failure.
      await this.prisma.intakeSubmission.delete({
        where: { id: submission.id },
      });
      throw err;
    }
    return { submissionId: submission.id };
  }
}
