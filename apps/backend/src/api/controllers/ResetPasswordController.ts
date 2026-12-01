import ContactsService from '@beabee/core/services/ContactsService';
import { normalizeEmailAddress } from '@beabee/core/utils';

import { Request } from 'express';
import {
  Body,
  JsonController,
  OnUndefined,
  Params,
  Post,
  Put,
  Req,
} from 'routing-controllers';

import {
  CreateResetPasswordDto,
  UpdateResetPasswordDto,
} from '#api/dto/ResetPasswordDto';
import { UUIDParams } from '#api/params/UUIDParams';
import { assertPasswordAuthEnabled, login } from '#api/utils/auth';
import { endSessions } from '#core/lib/sessions';

@JsonController('/reset-password')
export class ResetPasswordController {
  @OnUndefined(204)
  @Post()
  async create(@Body() data: CreateResetPasswordDto): Promise<void> {
    assertPasswordAuthEnabled();
    await ContactsService.resetPasswordBegin(normalizeEmailAddress(data.email));
  }

  @OnUndefined(204)
  @Put('/:id')
  async complete(
    @Req() req: Request,
    @Params() { id }: UUIDParams,
    @Body() data: UpdateResetPasswordDto
  ): Promise<void> {
    assertPasswordAuthEnabled();
    const contact = await ContactsService.resetPasswordComplete(id, data);
    await endSessions(contact.id);
    await login(req, contact);
  }
}
