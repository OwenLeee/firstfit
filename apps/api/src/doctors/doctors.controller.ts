import {
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { DoctorsService } from './doctors.service.js';
import { DOCTOR_PERIODS, DoctorDetailDto, DoctorRowDto } from './dto.js';
import { parseDoctorPeriod } from './parse.js';

const PERIOD = {
  name: 'period',
  required: false,
  schema: {
    type: 'string' as const,
    enum: [...DOCTOR_PERIODS],
    default: '90d',
  },
  description:
    '`90d` (default): cases scanned in the last 90 days; `all`: every case',
};

@ApiTags('doctors')
@Controller('doctors')
export class DoctorsController {
  constructor(
    @Inject(DoctorsService) private readonly doctors: DoctorsService,
  ) {}

  @Get()
  @ApiQuery(PERIOD)
  @ApiOkResponse({
    type: [DoctorRowDto],
    description:
      'Every dentist, always in surname order. There is no sort option',
  })
  @ApiBadRequestResponse({ description: 'period is not 90d or all' })
  list(@Query() query: Record<string, unknown>): Promise<DoctorRowDto[]> {
    return this.doctors.list(parseDoctorPeriod(query), new Date());
  }

  @Get(':id')
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiQuery(PERIOD)
  @ApiOkResponse({ type: DoctorDetailDto })
  @ApiBadRequestResponse({ description: 'period is not 90d or all' })
  @ApiNotFoundResponse({ description: 'No dentist with this id' })
  detail(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: Record<string, unknown>,
  ): Promise<DoctorDetailDto> {
    return this.doctors.detail(id, parseDoctorPeriod(query), new Date());
  }
}
