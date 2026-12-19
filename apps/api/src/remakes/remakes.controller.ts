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
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import {
  LogRemakeRequestDto,
  LogRemakeResultDto,
  RemakeDecisionRequestDto,
  RemakeViewDto,
  ShipRequestDto,
  ShipResultDto,
  WrongStatusDto,
} from './dto.js';
import { parseLogRemake, parseRemakeDecision, parseShip } from './parse.js';
import { RemakesService } from './remakes.service.js';

const ID = { name: 'id', type: String, format: 'uuid' };

@ApiTags('cases')
@Controller('cases')
export class RemakesController {
  constructor(
    @Inject(RemakesService) private readonly remakes: RemakesService,
  ) {}

  @Post(':id/ship')
  @HttpCode(HttpStatus.OK)
  @ApiParam(ID)
  @ApiBody({ type: ShipRequestDto })
  @ApiOkResponse({
    type: ShipResultDto,
    description:
      'From READY_FOR_DESIGN the case moves to SHIPPED. From QC_PASSED it is released to design and shipped in one step: two chained events, both or neither. The shipped event records the guarantee status at that moment',
  })
  @ApiBadRequestResponse({ description: 'shippedBy is blank or too long' })
  @ApiNotFoundResponse({ description: 'No case with this id' })
  @ApiConflictResponse({
    type: WrongStatusDto,
    description:
      'The case is not in QC_PASSED or READY_FOR_DESIGN (it may have just been shipped); `status` is the status it has now',
  })
  ship(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ShipRequestDto,
  ): Promise<ShipResultDto> {
    return this.remakes.ship(id, parseShip(body));
  }

  @Post(':id/remake')
  @ApiParam(ID)
  @ApiBody({ type: LogRemakeRequestDto })
  @ApiCreatedResponse({
    type: LogRemakeResultDto,
    description:
      "The remake is logged with a guarantee suggestion from the lab's policy, and the case moves to REMAKE_REVIEW",
  })
  @ApiBadRequestResponse({
    description:
      'An unknown reason, a requestedOn that is not a YYYY-MM-DD date or is in the future or before the case shipped, a note that is too long, or a blank or too long loggedBy',
  })
  @ApiNotFoundResponse({ description: 'No case with this id' })
  @ApiConflictResponse({
    type: WrongStatusDto,
    description:
      'The case is not SHIPPED (a remake may already be logged); `status` is the status it has now',
  })
  logRemake(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: LogRemakeRequestDto,
  ): Promise<LogRemakeResultDto> {
    return this.remakes.logRemake(id, parseLogRemake(body), new Date());
  }

  @Post(':id/remake/decision')
  @HttpCode(HttpStatus.OK)
  @ApiParam(ID)
  @ApiBody({ type: RemakeDecisionRequestDto })
  @ApiOkResponse({
    type: RemakeViewDto,
    description:
      'The decision is recorded in the event log and the case moves to REMAKE_IN_PROGRESS; the body is the remake as recorded',
  })
  @ApiBadRequestResponse({
    description:
      'An unknown outcome; a charge rate that is not a whole percent from 1 to 100 with CHARGED_PER_POLICY, or any charge rate with another outcome; a note that is too long; a blank decidedBy; or no note when the decision differs from the suggestion or the technician judges ("A note is required when the decision differs from the suggestion")',
  })
  @ApiNotFoundResponse({ description: 'No case with this id' })
  @ApiConflictResponse({
    schema: {
      oneOf: [
        { $ref: '#/components/schemas/RemakeViewDto' },
        { $ref: '#/components/schemas/WrongStatusDto' },
      ],
    },
    description:
      'The remake is already decided (the body is the remake as recorded), or the case has no remake waiting (the body names its status)',
  })
  decide(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RemakeDecisionRequestDto,
  ): Promise<RemakeViewDto> {
    return this.remakes.decide(id, parseRemakeDecision(body));
  }
}
