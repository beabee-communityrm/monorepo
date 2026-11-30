import { RESET_SECURITY_FLOW_TYPE } from '@beabee/beabee-common';

import { IsEmail, IsIn, IsOptional, IsString, Validate } from 'class-validator';

import IsPassword from '#api/validators/IsPassword';

export class CreateResetDeviceDto {
  @IsEmail()
  email!: string;

  /** Accepted for older clients, not used */
  @IsOptional()
  @IsString()
  resetUrl?: string;

  /** In the future, we might want to add more types of reset flows */
  @IsIn([RESET_SECURITY_FLOW_TYPE.TOTP])
  type!: RESET_SECURITY_FLOW_TYPE.TOTP;
}

export class UpdateResetDeviceDto {
  @Validate(IsPassword)
  password!: string;

  /** In the future, we might want to add more types of reset flows */
  @IsIn([RESET_SECURITY_FLOW_TYPE.TOTP])
  type!: RESET_SECURITY_FLOW_TYPE.TOTP;
}
