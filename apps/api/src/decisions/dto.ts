import { ApiProperty } from '@nestjs/swagger';
import { PAGE_SIZE_MAX } from '../paging.js';
import {
  ApprovalMode,
  DecidedBy,
  DecisionChoice,
  DecisionStatus,
} from '../generated/prisma/enums.js';

const OPTION_KEYS = ['rescan', 'proceed', 'call_me'] as const;

export class DecisionOptionDto {
  @ApiProperty({ enum: OPTION_KEYS, enumName: 'DecisionOptionKey' })
  key: (typeof OPTION_KEYS)[number];

  @ApiProperty({ type: String })
  label: string;

  @ApiProperty({ type: String })
  consequence: string;
}

/** An option as the technician sends it: the label is fixed by its key. */
export class SendDecisionOptionDto {
  @ApiProperty({ enum: OPTION_KEYS, enumName: 'DecisionOptionKey' })
  key: (typeof OPTION_KEYS)[number];

  @ApiProperty({
    type: String,
    required: false,
    description: 'Ignored: each option keeps the fixed label for its key',
  })
  label?: string;

  @ApiProperty({ type: String })
  consequence: string;
}

/** A dentist message: what the technician reviews and the dentist reads. */
export class DecisionDraftDto {
  @ApiProperty({ type: String })
  subject: string;

  @ApiProperty({ type: String })
  body: string;

  @ApiProperty({
    type: [String],
    description: 'Ids of the findings the message cites',
  })
  cited_findings: string[];

  @ApiProperty({ type: [DecisionOptionDto] })
  options: DecisionOptionDto[];
}

export class GuardrailDto {
  @ApiProperty({ type: Boolean })
  passed: boolean;

  @ApiProperty({ type: [String] })
  violations: string[];
}

export class AiDraftDto {
  @ApiProperty({ type: DecisionDraftDto })
  draft: DecisionDraftDto;

  @ApiProperty({ enum: ['llm', 'template'], enumName: 'DraftSource' })
  source: 'llm' | 'template';

  @ApiProperty({ type: GuardrailDto })
  guardrail: GuardrailDto;
}

export class DecisionPolicyDto {
  @ApiProperty({ type: 'integer' })
  number: number;

  @ApiProperty({ type: String })
  name: string;

  @ApiProperty({ type: String })
  approvedBy: string;

  @ApiProperty({ type: String, format: 'date-time' })
  approvedAt: string;
}

/** The fixed label a dentist sees on each option, from the engine. */
export class OptionLabelsDto {
  @ApiProperty({ type: String })
  rescan: string;

  @ApiProperty({ type: String })
  proceed: string;

  @ApiProperty({ type: String })
  call_me: string;
}

/** The latest decision request of a case. */
export class CaseDecisionDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id: string;

  @ApiProperty({ enum: DecisionStatus, enumName: 'DecisionStatus' })
  status: DecisionStatus;

  @ApiProperty({ enum: ApprovalMode, enumName: 'ApprovalMode' })
  approvalMode: ApprovalMode;

  @ApiProperty({
    type: DecisionPolicyDto,
    nullable: true,
    description:
      'The pre-approved policy that sent it; null for technician sends',
  })
  policy: DecisionPolicyDto | null;

  @ApiProperty({
    type: AiDraftDto,
    nullable: true,
    description: 'The AI draft; null while drafting or when drafting failed',
  })
  aiDraft: AiDraftDto | null;

  @ApiProperty({
    type: OptionLabelsDto,
    description:
      'The fixed label of each option; the technician edits only the consequence',
  })
  optionLabels: OptionLabelsDto;

  @ApiProperty({ type: String, nullable: true })
  draftError: string | null;

  @ApiProperty({
    type: DecisionDraftDto,
    nullable: true,
    description: 'The message as sent to the dentist',
  })
  finalMessage: DecisionDraftDto | null;

  @ApiProperty({ type: String, nullable: true })
  reviewedBy: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  tokenExpiresAt: string | null;

  @ApiProperty({
    enum: DecisionChoice,
    enumName: 'DecisionChoice',
    nullable: true,
  })
  choice: DecisionChoice | null;

  @ApiProperty({ enum: DecidedBy, enumName: 'DecidedBy', nullable: true })
  decidedBy: DecidedBy | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decidedAt: string | null;
}

export class SendDecisionRequestDto {
  @ApiProperty({ type: String })
  subject: string;

  @ApiProperty({ type: String })
  body: string;

  @ApiProperty({ type: [SendDecisionOptionDto] })
  options: SendDecisionOptionDto[];

  @ApiProperty({
    type: String,
    description: 'Name of the reviewing technician',
  })
  reviewedBy: string;
}

export class DentistLinkDto {
  @ApiProperty({ type: String })
  dentistUrl: string;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt: string;
}

export class GuardrailViolationsDto {
  @ApiProperty({ type: [String] })
  violations: string[];
}

export class AutoSentDto {
  @ApiProperty({ type: String, format: 'uuid' })
  caseId: string;

  @ApiProperty({ type: 'integer' })
  toothFdi: number;

  @ApiProperty({ type: String })
  doctorName: string;

  @ApiProperty({ type: 'integer', nullable: true })
  policyNumber: number | null;

  @ApiProperty({ type: String, format: 'date-time' })
  sentAt: string;

  @ApiProperty({ enum: DecisionStatus, enumName: 'DecisionStatus' })
  status: DecisionStatus;

  @ApiProperty({
    enum: DecisionChoice,
    enumName: 'DecisionChoice',
    nullable: true,
  })
  choice: DecisionChoice | null;

  @ApiProperty({
    type: Boolean,
    description: 'The case is generated history, not a real case',
  })
  synthetic: boolean;
}

/** One page of the requests sent automatically under a policy. */
export class AutoSentPageDto {
  @ApiProperty({
    type: [AutoSentDto],
    description:
      'The requests on this page, newest sent first, then by decision id; empty past the last page',
  })
  items: AutoSentDto[];

  @ApiProperty({
    type: 'integer',
    minimum: 0,
    description: 'Number of requests sent automatically',
  })
  total: number;

  @ApiProperty({
    type: 'integer',
    minimum: 1,
    description: 'This page, from 1',
  })
  page: number;

  @ApiProperty({
    type: 'integer',
    minimum: 1,
    maximum: PAGE_SIZE_MAX,
    description: 'Requests per page',
  })
  pageSize: number;
}
