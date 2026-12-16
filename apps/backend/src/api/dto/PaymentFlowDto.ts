import {
  CompletePaymentFlowV2Data,
  PaymentFlowParams,
  PaymentFlowResult,
  PaymentMethod,
} from '@beabee/beabee-common';

import { Type } from 'class-transformer';
import {
  IsEnum,
  IsOptional,
  IsString,
  NotEquals,
  ValidateNested,
} from 'class-validator';

import IsTrustedUrl from '#api/validators/IsTrustedUrl';

export class PaymentFlowResultDto implements PaymentFlowResult {
  @IsOptional()
  @IsString()
  clientSecret?: string;

  @IsOptional()
  @IsString()
  redirectUrl?: string;
}

export class StartPaymentFlowDto {
  @IsTrustedUrl()
  completeUrl!: string;

  @IsEnum(PaymentMethod)
  @NotEquals(PaymentMethod.Manual)
  @IsOptional()
  paymentMethod?: PaymentFlowParams['paymentMethod'];
}

export class CompletePaymentFlowDto {
  @IsString()
  paymentFlowId!: string;
}

export class CompletePaymentFlowParamsV2Dto {
  /** The ID the provider handed the member back with */
  @IsString()
  id!: string;
}

export class CompletePaymentFlowV2Dto implements CompletePaymentFlowV2Data {
  @ValidateNested()
  @Type(() => CompletePaymentFlowParamsV2Dto)
  payment!: CompletePaymentFlowParamsV2Dto;
}
