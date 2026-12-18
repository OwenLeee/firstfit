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
import { ConfirmRxDto, RxConfirmResultDto } from '../cases/dto.js';
import { Material } from '../generated/prisma/enums.js';
import { QcDecider, type RxConfirm } from '../qc/qc-decider.service.js';
import {
  type ConfirmedFields,
  FDI_TEETH,
  SHADE_MAX_LENGTH,
} from './confirm-fields.js';

const MATERIALS = new Set<string>(Object.values(Material));
const TEETH = new Set(FDI_TEETH);

/**
 * The confirm's shape: each field it gives must be a valid value. Which
 * fields it must give depends on the case, so the decider checks that.
 */
function parseConfirm(body: unknown): RxConfirm {
  const b = (body ?? {}) as Partial<Record<keyof ConfirmRxDto, unknown>>;
  const fields: ConfirmedFields = {};
  if (b.material !== undefined) {
    if (typeof b.material !== 'string' || !MATERIALS.has(b.material)) {
      throw new BadRequestException(
        `material must be one of ${[...MATERIALS].join(', ')}`,
      );
    }
    fields.material = b.material as Material;
  }
  if (b.toothFdi !== undefined) {
    if (typeof b.toothFdi !== 'number' || !TEETH.has(b.toothFdi)) {
      throw new BadRequestException(
        'toothFdi must be an FDI tooth number: 11-18, 21-28, 31-38 or 41-48',
      );
    }
    fields.toothFdi = b.toothFdi;
  }
  if (b.shade !== undefined) {
    const shade = typeof b.shade === 'string' ? b.shade.trim() : '';
    if (shade === '' || shade.length > SHADE_MAX_LENGTH) {
      throw new BadRequestException(
        `shade must be 1 to ${SHADE_MAX_LENGTH} characters`,
      );
    }
    fields.shade = shade;
  }
  if (typeof b.confirmedBy !== 'string' || b.confirmedBy.trim() === '') {
    throw new BadRequestException('confirmedBy must be a non-empty string');
  }
  return { fields, confirmedBy: b.confirmedBy.trim() };
}

@ApiTags('cases')
@Controller('cases')
export class RxController {
  constructor(private readonly decider: QcDecider) {}

  @Post(':id/rx/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiBody({
    type: ConfirmRxDto,
    description:
      'One confirm settles every open question on the Rx at once, so it gives a value for each field with an open issue (see `rx.confirmFields` on the case) and for no other: a field left out, or one given without an open issue, is 400 with a plain reason.',
  })
  @ApiOkResponse({
    type: RxConfirmResultDto,
    description:
      "Rx confirmed: every open question on it is settled. In RX_REVIEW the QC result is recorded. Otherwise the status stays: a passed case whose guarantee was PENDING_RX is now ELIGIBLE; in PENDING_REVIEW the message is redrafted without the settled questions, and a confirmed material makes the threshold the material's; in AWAITING_DECISION or ON_HOLD the confirm is recorded only",
  })
  @ApiBadRequestResponse({
    description:
      'A field with an invalid value (unknown material, a tooth not in the FDI set, an empty or too long shade), no confirmedBy, an open field left out, or a field given that has no open question',
  })
  @ApiNotFoundResponse({ description: 'No case with this id' })
  @ApiConflictResponse({
    description:
      "Refused, with a plain reason in `message`: the case is in no status that takes a confirm, its Rx is already confirmed or has no open question, the confirmed tooth is not the case's tooth, or the measured clearance does not fit the confirmed material (a passed case would fail, a flagged case in review would pass)",
  })
  confirm(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ConfirmRxDto,
  ): Promise<RxConfirmResultDto> {
    return this.decider.confirmRx(id, parseConfirm(body));
  }
}
