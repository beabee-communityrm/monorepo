import { IsEmail, IsOptional, IsString, Validate } from 'class-validator';

import IsPassword from '#api/validators/IsPassword';
import IsTrustedUrl from '#api/validators/IsTrustedUrl';

export class CreateResetPasswordDto {
  @IsEmail()
  email!: string;

  @IsTrustedUrl()
  resetUrl!: string;
}

export class UpdateResetPasswordDto {
  @Validate(IsPassword)
  password!: string;

  /** If MFA is enabled, we need to provide the token */
  @IsOptional()
  @IsString()
  token?: string;
}
