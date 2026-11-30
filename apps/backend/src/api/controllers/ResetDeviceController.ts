import ContactsService from '@beabee/core/services/ContactsService';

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
  CreateResetDeviceDto,
  UpdateResetDeviceDto,
} from '#api/dto/ResetDeviceDto';
import { UUIDParams } from '#api/params/UUIDParams';
import { assertPasswordAuthEnabled, login } from '#api/utils/auth';

@JsonController('/reset-device')
export class ResetDeviceController {
  @OnUndefined(204)
  @Post()
  @UseBefore(
    // 5 resets per minute per IP
    RateLimit({
      guest: { points: 5, duration: 60, keyPrefix: 'reset-device' },
      user: { points: 5, duration: 60, keyPrefix: 'reset-device' },
    })
  )
  async create(@Body() data: CreateResetDeviceDto): Promise<void> {
    assertPasswordAuthEnabled();
    await ContactsService.resetDeviceBegin(data.email, data.type);
  }

  @OnUndefined(204)
  @Put('/:id')
  @UseBefore(
    // 10 attempts per minute per IP
    RateLimit({
      guest: { points: 10, duration: 60, keyPrefix: 'reset-device-done' },
      user: { points: 10, duration: 60, keyPrefix: 'reset-device-done' },
    })
  )
  async complete(
    @Req() req: Request,
    @Params() { id }: UUIDParams,
    @Body() data: UpdateResetDeviceDto
  ): Promise<void> {
    assertPasswordAuthEnabled();
    const contact = await ContactsService.resetDeviceComplete(
      id,
      data.password
    );
    await login(req, contact);
  }
}
