import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
} from '@nestjs/common';
import {
  ApiBody,
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import type { AutoSendPolicy } from '../generated/prisma/client.js';
import {
  Material,
  QcFindingType,
  Severity,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';

export class PolicyDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id: string;

  @ApiProperty({ type: 'integer', description: 'Number shown to the lab' })
  number: number;

  @ApiProperty({ type: String })
  name: string;

  @ApiProperty({ enum: QcFindingType, enumName: 'QcFindingType' })
  findingType: QcFindingType;

  @ApiProperty({ enum: Material, enumName: 'Material' })
  material: Material;

  @ApiProperty({
    enum: Severity,
    enumName: 'Severity',
    description: 'Highest finding severity the policy sends on its own',
  })
  maxSeverity: Severity;

  @ApiProperty({
    type: Boolean,
    description: 'Off: matching cases go to technician review',
  })
  enabled: boolean;

  @ApiProperty({ type: String })
  templateId: string;

  @ApiProperty({ type: 'integer' })
  templateVersion: number;

  @ApiProperty({ type: String })
  language: string;

  @ApiProperty({ type: String })
  approvedBy: string;

  @ApiProperty({ type: String, format: 'date-time' })
  approvedAt: string;
}

export class UpdatePolicyDto {
  @ApiProperty({ type: Boolean })
  enabled: boolean;
}

function toDto(p: AutoSendPolicy): PolicyDto {
  return {
    id: p.id,
    number: p.number,
    name: p.name,
    findingType: p.findingType,
    material: p.material,
    maxSeverity: p.maxSeverity,
    enabled: p.enabled,
    templateId: p.templateId,
    templateVersion: p.templateVersion,
    language: p.language,
    approvedBy: p.approvedBy,
    approvedAt: p.approvedAt.toISOString(),
  };
}

/** The lab's pre-approved auto-send policies and their on/off switch. */
@ApiTags('policies')
@Controller('policies')
export class PoliciesController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Get()
  @ApiOkResponse({ type: [PolicyDto] })
  async list(): Promise<PolicyDto[]> {
    const rows = await this.prisma.autoSendPolicy.findMany({
      orderBy: [{ labId: 'asc' }, { number: 'asc' }],
    });
    return rows.map(toDto);
  }

  /**
   * The kill switch. Takes effect for the next case routed, including one
   * already flagged whose message has not been sent yet.
   */
  @Patch(':id')
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiBody({ type: UpdatePolicyDto })
  @ApiOkResponse({ type: PolicyDto })
  @ApiBadRequestResponse({ description: 'enabled is not a boolean' })
  @ApiNotFoundResponse({ description: 'No policy with this id' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdatePolicyDto,
  ): Promise<PolicyDto> {
    const enabled = (body as Partial<UpdatePolicyDto> | undefined)?.enabled;
    if (typeof enabled !== 'boolean') {
      throw new BadRequestException('enabled must be a boolean');
    }
    const { count } = await this.prisma.autoSendPolicy.updateMany({
      where: { id },
      data: { enabled },
    });
    if (count === 0) throw new NotFoundException(`Policy ${id} not found`);
    return toDto(
      await this.prisma.autoSendPolicy.findUniqueOrThrow({ where: { id } }),
    );
  }
}
