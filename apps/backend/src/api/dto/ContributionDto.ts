import {
  ContributionPeriod,
  ManualPaymentData,
  PaymentMethod,
  StartManualContributionData,
} from '@beabee/beabee-common';

import { Type } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

import IsTrustedUrl from '#api/validators/IsTrustedUrl';
import IsValidPayFee from '#api/validators/IsValidPayFee';
import MinContributionAmount from '#api/validators/MinContributionAmount';

import { StartPaymentFlowDto } from './PaymentFlowDto.js';

export class UpdateContributionDto {
  @MinContributionAmount()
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
  paymentMethod!: PaymentMethod;
}

export class ManualPaymentDto implements ManualPaymentData {
  @Equals('manual')
  method!: 'manual';

  @IsOptional()
  @IsString()
  source?: string;

  @IsOptional()
  @IsString()
  reference?: string;
}

export class StartManualContributionDto implements StartManualContributionData {
  @IsOptional()
  @IsNumber()
  amount?: number;

  @IsOptional()
  @IsEnum(ContributionPeriod)
  period?: ContributionPeriod;

  @ValidateNested()
  @Type(() => ManualPaymentDto)
  payment!: ManualPaymentDto;
}
