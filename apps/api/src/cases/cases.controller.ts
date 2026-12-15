import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CasesService } from './cases.service.js';
import { CaseDetailDto, CaseSummaryDto } from './dto.js';

@ApiTags('cases')
@Controller('cases')
export class CasesController {
  constructor(private readonly cases: CasesService) {}

  @Get()
  @ApiOkResponse({ type: [CaseSummaryDto] })
  list(): Promise<CaseSummaryDto[]> {
    return this.cases.list();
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
