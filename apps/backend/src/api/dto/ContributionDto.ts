import {
  ContributionPeriod,
  ContributionType,
  PaymentMethod,
} from '@beabee/beabee-common';

import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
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
  paymentMethod!: PaymentMethod;
}

export class ForceUpdateContributionDto {
  @IsIn([ContributionType.Manual, ContributionType.None])
  type!: ContributionType.Manual | ContributionType.None;

  @IsOptional()
  @IsInt()
  amount?: number;

  @IsOptional()
  @IsEnum(ContributionPeriod)
  period?: ContributionPeriod;

  @IsOptional()
  @IsString()
  source?: string;

  @IsOptional()
  @IsString()
  reference?: string;
}
