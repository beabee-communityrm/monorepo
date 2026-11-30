import { IsEmail, IsOptional, IsString, Validate } from 'class-validator';

import IsPassword from '#api/validators/IsPassword';

export class CreateResetPasswordDto {
  @IsEmail()
  email!: string;

  /** Accepted for older clients, not used */
  @IsOptional()
  @IsString()
  resetUrl?: string;
}

export class UpdateResetPasswordDto {
  @Validate(IsPassword)
  password!: string;

  /** If MFA is enabled, we need to provide the token */
  @IsOptional()
  @IsString()
  token?: string;
}
