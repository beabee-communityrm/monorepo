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
  UseBefore,
} from 'routing-controllers';

import { RateLimit } from '#api/decorators/RateLimit';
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
  @UseBefore(
    // 5 resets per minute per IP
    RateLimit({
      guest: { points: 5, duration: 60, keyPrefix: 'reset-pw' },
      user: { points: 5, duration: 60, keyPrefix: 'reset-pw' },
    })
  )
  async create(@Body() data: CreateResetPasswordDto): Promise<void> {
    assertPasswordAuthEnabled();
    await ContactsService.resetPasswordBegin(normalizeEmailAddress(data.email));
  }

  @OnUndefined(204)
  @Put('/:id')
  @UseBefore(
    // 10 attempts per minute per IP
    RateLimit({
      guest: { points: 10, duration: 60, keyPrefix: 'reset-pw-done' },
      user: { points: 10, duration: 60, keyPrefix: 'reset-pw-done' },
    }),
    // 5 attempts per 15 minutes per reset link, from any address
    RateLimit(
      {
        guest: { points: 5, duration: 15 * 60, keyPrefix: 'reset-pw-link' },
        user: { points: 5, duration: 15 * 60, keyPrefix: 'reset-pw-link' },
      },
      { key: (req) => String(req.params.id) }
    )
  )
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
