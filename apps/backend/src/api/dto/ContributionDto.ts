import {
  ContributionPeriod,
  PaymentFlowParams,
  PaymentMethod,
  StartContributionV2Data,
  StartManualContributionData,
  UpdatePaymentMethodV2Data,
} from '@beabee/beabee-common';
import PaymentFlowServiceV2 from '@beabee/core/services/PaymentFlowServiceV2';

import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  NotEquals,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import IsTrustedUrl from '#api/validators/IsTrustedUrl';
import IsValidContributionAmount from '#api/validators/IsValidContributionAmount';
import IsValidPayFee from '#api/validators/IsValidPayFee';

import { StartPaymentFlowDto } from './PaymentFlowDto.js';
import {
  PaymentFlowParamsV2Dto,
  PaymentFlowParamsV2ManualDto,
  paymentFlowParamsV2Type,
} from './PaymentFlowParamsV2Dto.js';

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

export class StartManualContributionDto implements StartManualContributionData {
  @IsInt()
  amount!: number;

  @IsEnum(ContributionPeriod)
  period!: ContributionPeriod;

  @ValidateNested()
  @Type(() => PaymentFlowParamsV2ManualDto)
  payment!: PaymentFlowParamsV2ManualDto;
}

/**
 * Whether a member can start the flow themselves. One that needs an admin
 * records what is paid elsewhere: any whole amount, and no fee
 */
function isMemberFlow(data: object): boolean {
  const { payment } = data as StartContributionV2Dto; // The object under validation
  return !PaymentFlowServiceV2.needsAdmin(payment?.method);
}

export class StartContributionV2Dto implements StartContributionV2Data {
  @IsValidContributionAmount(undefined, isMemberFlow)
  amount!: number;

  @IsEnum(ContributionPeriod)
  period!: ContributionPeriod;

  @ValidateIf(isMemberFlow)
  @IsValidPayFee()
  payFee?: boolean;

  @ValidateNested()
  @Type(() => Object, paymentFlowParamsV2Type)
  payment!: PaymentFlowParamsV2Dto;
}

export class UpdatePaymentMethodV2Dto implements UpdatePaymentMethodV2Data {
  @ValidateNested()
  @Type(() => Object, paymentFlowParamsV2Type)
  payment!: PaymentFlowParamsV2Dto;
}
