import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBody,
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  AutoSentDto,
  DentistLinkDto,
  GuardrailViolationsDto,
  SendDecisionRequestDto,
} from './dto.js';
import { DecisionsService } from './decisions.service.js';

/** Technician actions on a case's decision request. */
@ApiTags('decisions')
@Controller()
export class DecisionsController {
  constructor(
    @Inject(DecisionsService) private readonly decisions: DecisionsService,
  ) {}

  @Post('cases/:id/decision-request/send')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiBody({ type: SendDecisionRequestDto })
  @ApiOkResponse({ type: DentistLinkDto })
  @ApiBadRequestResponse({ description: 'The request body is malformed' })
  @ApiNotFoundResponse({ description: 'No case with this id' })
  @ApiConflictResponse({ description: 'No reviewed draft waiting to be sent' })
  @ApiResponse({
    status: 422,
    type: GuardrailViolationsDto,
    description: 'The message fails the guardrail; nothing was sent',
  })
  @ApiServiceUnavailableResponse({ description: 'The checker is unreachable' })
  send(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SendDecisionRequestDto,
  ): Promise<DentistLinkDto> {
    return this.decisions.send(id, body);
  }

  @Post('cases/:id/decision-request/redraft')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiAcceptedResponse({ description: 'A new draft was requested' })
  @ApiNotFoundResponse({ description: 'No case with this id' })
  @ApiConflictResponse({ description: 'The case has no draft to redo' })
  redraft(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.decisions.redraft(id);
  }

  @Post('cases/:id/decision-request/link')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiOkResponse({ type: DentistLinkDto })
  @ApiNotFoundResponse({ description: 'No case with this id' })
  @ApiConflictResponse({ description: 'No sent request to relink' })
  link(@Param('id', ParseUUIDPipe) id: string): Promise<DentistLinkDto> {
    return this.decisions.rotateLink(id);
  }

  @Get('decisions/auto-sent')
  @ApiOkResponse({ type: [AutoSentDto] })
  autoSent(): Promise<AutoSentDto[]> {
    return this.decisions.autoSent();
  }
}
