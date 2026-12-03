import {
  PaymentFlowParams,
  PaymentFlowResult,
  PaymentMethod,
} from '@beabee/beabee-common';

import { IsEnum, IsOptional, IsString, NotEquals } from 'class-validator';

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
