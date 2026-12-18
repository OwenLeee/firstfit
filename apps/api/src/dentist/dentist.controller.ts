import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiGoneResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { DentistService } from './dentist.service.js';
import {
  DentistDecisionRequestDto,
  DentistLinkErrorDto,
  DentistViewDto,
} from './dto.js';

const TOKEN = {
  name: 'token',
  type: String,
  description: 'The magic-link token',
};

/**
 * The dentist's decision page, reached by a magic link without a login. Only
 * the token is in the URL: never a case id.
 */
@ApiTags('dentist')
@Controller('d')
export class DentistController {
  constructor(
    @Inject(DentistService) private readonly dentist: DentistService,
  ) {}

  @Get(':token')
  @ApiParam(TOKEN)
  @ApiOkResponse({ type: DentistViewDto })
  @ApiNotFoundResponse({
    type: DentistLinkErrorDto,
    description: 'Unknown or replaced link',
  })
  @ApiGoneResponse({ type: DentistLinkErrorDto, description: 'Expired link' })
  view(@Param('token') token: string): Promise<DentistViewDto> {
    return this.dentist.view(token);
  }

  @Post(':token/decision')
  @HttpCode(HttpStatus.OK)
  @ApiParam(TOKEN)
  @ApiBody({ type: DentistDecisionRequestDto })
  @ApiOkResponse({ type: DentistViewDto })
  @ApiBadRequestResponse({ description: 'The request body is malformed' })
  @ApiNotFoundResponse({
    type: DentistLinkErrorDto,
    description: 'Unknown or replaced link',
  })
  @ApiGoneResponse({ type: DentistLinkErrorDto, description: 'Expired link' })
  @ApiConflictResponse({
    type: DentistViewDto,
    description: 'A choice was already recorded; the body shows it',
  })
  decide(
    @Param('token') token: string,
    @Body() body: DentistDecisionRequestDto,
  ): Promise<DentistViewDto> {
    return this.dentist.decide(token, body);
  }
}
