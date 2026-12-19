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
import { NAME_MAX_LENGTH } from '../text-limits.js';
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
  if (b.confirmedBy.trim().length > NAME_MAX_LENGTH) {
    throw new BadRequestException(
      `confirmedBy must be at most ${NAME_MAX_LENGTH} characters`,
    );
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
      'A confirm settles the open questions it gives a value for: at least one field with an open issue (see `rx.confirmFields` on the case), and in RX_REVIEW the material. Fields left out stay open for a later confirm. Giving no open field, leaving out the material in RX_REVIEW, or giving a field without an open issue (including one an earlier confirm settled) is 400 with a plain reason.',
  })
  @ApiOkResponse({
    type: RxConfirmResultDto,
    description:
      "The given fields are settled. In RX_REVIEW the QC result is recorded (a pass is PENDING_RX while any Rx question is left open). Otherwise the status stays: a passed case whose guarantee was PENDING_RX becomes ELIGIBLE once no Rx question is left open; in PENDING_REVIEW the message is redrafted without the settled questions, and a confirmed material makes the threshold the material's; in AWAITING_DECISION, ON_HOLD, READY_FOR_DESIGN or FOLLOW_UP the confirm is recorded only: the message sent to the dentist, the threshold, the clearance finding and the guarantee (even PENDING_RX) stay as they are, and no material is refused for the measured clearance",
  })
  @ApiBadRequestResponse({
    description:
      "A field with an invalid value (unknown material, a tooth not in the FDI set or not the case's tooth, an empty or too long shade), no confirmedBy, no open field given, no material in RX_REVIEW, or a field given that has no open question",
  })
  @ApiNotFoundResponse({ description: 'No case with this id' })
  @ApiConflictResponse({
    description:
      'Refused, with a plain reason in `message`: the case is in no status that takes a confirm, its Rx has no open question of any kind (already confirmed, or none raised), or the measured clearance does not fit the confirmed material (a passed case would fail, a flagged case in review would pass)',
  })
  confirm(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ConfirmRxDto,
  ): Promise<RxConfirmResultDto> {
    return this.decider.confirmRx(id, parseConfirm(body));
  }
}
