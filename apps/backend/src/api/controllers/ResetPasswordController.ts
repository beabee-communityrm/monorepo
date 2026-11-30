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

@JsonController('/reset-password')
export class ResetPasswordController {
  @OnUndefined(204)
  @Post()
  @UseBefore(
    RateLimit({
      guest: { points: 5, duration: 60 }, // 5 resets per minute per IP
      user: { points: 5, duration: 60 },
    })
  )
  async create(@Body() data: CreateResetPasswordDto): Promise<void> {
    assertPasswordAuthEnabled();
    await ContactsService.resetPasswordBegin(
      normalizeEmailAddress(data.email),
      data.resetUrl
    );
  }

  @OnUndefined(204)
  @Put('/:id')
  @UseBefore(
    RateLimit({
      guest: { points: 10, duration: 60 }, // 10 attempts per minute per IP
      user: { points: 10, duration: 60 },
    }),
    // 5 attempts per 15 minutes per reset link, from any address
    RateLimit(
      {
        guest: { points: 5, duration: 15 * 60 },
        user: { points: 5, duration: 15 * 60 },
      },
      (req) => String(req.params.id)
    )
  )
  async complete(
    @Req() req: Request,
    @Params() { id }: UUIDParams,
    @Body() data: UpdateResetPasswordDto
  ): Promise<void> {
    assertPasswordAuthEnabled();
    const contact = await ContactsService.resetPasswordComplete(id, data);
    await login(req, contact);
  }
}
