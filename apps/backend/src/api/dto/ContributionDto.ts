import {
  ContributionPeriod,
  GoCardlessPaymentData,
  ManualPaymentData,
  PaymentFlowParams,
  PaymentMethod,
  StartManualContributionData,
} from '@beabee/beabee-common';

import { Type } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  NotEquals,
  ValidateNested,
} from 'class-validator';

import IsTrustedUrl from '#api/validators/IsTrustedUrl';
import IsValidContributionAmount from '#api/validators/IsValidContributionAmount';
import IsValidPayFee from '#api/validators/IsValidPayFee';

import { StartPaymentFlowDto } from './PaymentFlowDto.js';

export class UpdateContributionDto {
  @IsValidContributionAmount()
  amount!: number;

  @IsEnum(ContributionPeriod)
  period!: ContributionPeriod;

  @IsValidPayFee()
  payFee!: boolean;

  @IsBoolean()
  prorate!: boolean;
}

export class StartContributionDto
  extends UpdateContributionDto
  implements StartPaymentFlowDto
{
  @IsTrustedUrl()
  completeUrl!: string;

  @IsEnum(PaymentMethod)
  @NotEquals(PaymentMethod.Manual)
  paymentMethod!: PaymentFlowParams['paymentMethod'];
}

export class ManualPaymentDto implements ManualPaymentData {
  @Equals(PaymentMethod.Manual)
  method!: PaymentMethod.Manual;

  @IsOptional()
  @IsString()
  source?: string;

  @IsOptional()
  @IsString()
  reference?: string;
}

export class GoCardlessPaymentDto implements GoCardlessPaymentData {
  @Equals(PaymentMethod.GoCardlessDirectDebit)
  method!: PaymentMethod.GoCardlessDirectDebit;

  @IsTrustedUrl()
  returnUrl!: string;
}

export class StartManualContributionDto implements StartManualContributionData {
  @IsInt()
  amount!: number;

  @IsEnum(ContributionPeriod)
  period!: ContributionPeriod;

  @ValidateNested()
  @Type(() => ManualPaymentDto)
  payment!: ManualPaymentDto;
}

export class StartContributionWithPaymentDto {
  @IsValidContributionAmount()
  amount!: number;

  @IsEnum(ContributionPeriod)
  period!: ContributionPeriod;

  @IsValidPayFee()
  payFee!: boolean;

  @ValidateNested()
  @Type(() => GoCardlessPaymentDto)
  payment!: GoCardlessPaymentDto;
}

export class UpdateManualPaymentMethodDto {
  @ValidateNested()
  @Type(() => ManualPaymentDto)
  payment!: ManualPaymentDto;
}

export class UpdatePaymentMethodDto {
  @ValidateNested()
  @Type(() => GoCardlessPaymentDto)
  payment!: GoCardlessPaymentDto;
}
