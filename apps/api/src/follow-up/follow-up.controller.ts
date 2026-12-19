import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { WrongStatusDto } from '../case-steps.js';
import { FollowUpService } from './follow-up.service.js';
import {
  FollowUpRequestDto,
  FollowUpResultDto,
  parseFollowUp,
} from './parse.js';

@ApiTags('cases')
@Controller('cases')
export class FollowUpController {
  constructor(
    @Inject(FollowUpService) private readonly followUp: FollowUpService,
  ) {}

  @Post(':id/follow-up')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiBody({ type: FollowUpRequestDto })
  @ApiOkResponse({
    type: FollowUpResultDto,
    description:
      'The outcome is recorded in the event log: RESCAN moves the case to ON_HOLD, PROCEED to READY_FOR_DESIGN',
  })
  @ApiBadRequestResponse({
    description:
      'outcome is not RESCAN or PROCEED, or note or recordedBy is blank or too long',
  })
  @ApiNotFoundResponse({ description: 'No case with this id' })
  @ApiConflictResponse({
    type: WrongStatusDto,
    description:
      'The case is not in FOLLOW_UP (an outcome may already be recorded); `status` is the status it has now',
  })
  record(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: FollowUpRequestDto,
  ): Promise<FollowUpResultDto> {
    return this.followUp.record(id, parseFollowUp(body));
  }
}
