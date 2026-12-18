import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBody,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { ConfirmMaterialDto, RxConfirmResultDto } from '../cases/dto.js';
import { Material } from '../generated/prisma/enums.js';
import { QcDecider } from '../qc/qc-decider.service.js';

const MATERIALS = new Set<string>(Object.values(Material));

function parseConfirm(body: unknown): ConfirmMaterialDto {
  const b = (body ?? {}) as Partial<Record<keyof ConfirmMaterialDto, unknown>>;
  if (typeof b.material !== 'string' || !MATERIALS.has(b.material)) {
    throw new BadRequestException(
      `material must be one of ${[...MATERIALS].join(', ')}`,
    );
  }
  if (typeof b.confirmedBy !== 'string' || b.confirmedBy.trim() === '') {
    throw new BadRequestException('confirmedBy must be a non-empty string');
  }
  return {
    material: b.material as Material,
    confirmedBy: b.confirmedBy.trim(),
  };
}

@ApiTags('cases')
@Controller('cases')
export class RxController {
  constructor(private readonly decider: QcDecider) {}

  @Post(':id/rx/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiBody({ type: ConfirmMaterialDto })
  @ApiOkResponse({
    type: RxConfirmResultDto,
    description:
      "Material confirmed. In RX_REVIEW the QC result is recorded. Otherwise the status stays: a passed case whose guarantee was PENDING_RX is now ELIGIBLE; in PENDING_REVIEW the threshold becomes the material's and the message is redrafted; in AWAITING_DECISION or ON_HOLD the confirm is recorded only",
  })
  @ApiBadRequestResponse({ description: 'Unknown material or no confirmedBy' })
  @ApiNotFoundResponse({ description: 'No case with this id' })
  @ApiConflictResponse({
    description:
      'Refused, with a plain reason in `message`: the case is in no status that takes a confirm, its material is already confirmed or has no open question, or the measured clearance does not fit the material (a passed case would fail, a flagged case in review would pass)',
  })
  confirm(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ConfirmMaterialDto,
  ): Promise<RxConfirmResultDto> {
    const { material, confirmedBy } = parseConfirm(body);
    return this.decider.confirmMaterial(id, material, confirmedBy);
  }
}
