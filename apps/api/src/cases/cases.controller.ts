import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CaseStatus } from '../generated/prisma/enums.js';
import { CasesService } from './cases.service.js';
import {
  CASE_LIST_VIEWS,
  PAGE_SIZE_DEFAULT,
  PAGE_SIZE_MAX,
  parseCaseListQuery,
} from './case-list-query.js';
import { CaseDetailDto, CasePageDto } from './dto.js';

@ApiTags('cases')
@Controller('cases')
export class CasesController {
  constructor(private readonly cases: CasesService) {}

  @Get()
  @ApiQuery({
    name: 'page',
    required: false,
    schema: { type: 'integer', minimum: 1, default: 1 },
    description: 'Page number, from 1; a page past the last one is empty',
  })
  @ApiQuery({
    name: 'pageSize',
    required: false,
    schema: {
      type: 'integer',
      minimum: 1,
      maximum: PAGE_SIZE_MAX,
      default: PAGE_SIZE_DEFAULT,
    },
  })
  @ApiQuery({
    name: 'view',
    required: false,
    schema: { type: 'string', enum: [...CASE_LIST_VIEWS], default: 'open' },
    description:
      '`open` (default): every case not shipped yet, and remakes waiting for a decision; `review`: the cases waiting for the lab; `shipped`: shipped cases without a remake; `all`: every case. Items are newest first by creation time, except `shipped`, newest first by ship time; the id breaks ties',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: CaseStatus,
    enumName: 'CaseStatus',
    description:
      'Only the cases in this status; combines with view. reviewTotal still counts the whole list',
  })
  @ApiOkResponse({ type: CasePageDto })
  @ApiBadRequestResponse({
    description:
      'page, pageSize, view or status is not one of its allowed values, or is given more than once',
  })
  list(@Query() query: Record<string, unknown>): Promise<CasePageDto> {
    return this.cases.list(parseCaseListQuery(query));
  }

  @Get(':id')
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiOkResponse({ type: CaseDetailDto })
  @ApiNotFoundResponse({ description: 'No case with this id' })
  get(@Param('id', ParseUUIDPipe) id: string): Promise<CaseDetailDto> {
    return this.cases.get(id);
  }

  @Post(':id/qc/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiAcceptedResponse({ description: 'QC job re-enqueued' })
  @ApiNotFoundResponse({ description: 'No case with this id' })
  @ApiConflictResponse({ description: 'The case has no QC error to retry' })
  retryQc(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.cases.retryQc(id);
  }
}
