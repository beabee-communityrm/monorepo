import {
  ConfirmSignupResult,
  ContributionPeriod,
  CreatePaymentV2Data,
  NewsletterStatus,
  StartContributionV2Data,
} from '@beabee/beabee-common';

import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

import { GetContactOriginDto } from '#api/dto/ContactOriginDto';
import { StartContributionDto } from '#api/dto/ContributionDto';
import { PaymentFlowParamsV2StripeDto } from '#api/dto/PaymentFlowParamsV2Dto';
import { isPaymentFlowV2Request } from '#api/utils/payment-flow';
import IsTrustedUrl from '#api/validators/IsTrustedUrl';
import IsValidContributionAmount from '#api/validators/IsValidContributionAmount';
import IsValidPayFee from '#api/validators/IsValidPayFee';
import IsVatNumber from '#api/validators/IsVatNumber';

import { CreatePaymentDto } from './PaymentDto.js';
import { CompletePaymentFlowDto } from './PaymentFlowDto.js';

/** Whether a part of a signup request is for the V2 payment flow */
function isPaymentFlowV2(part: unknown): boolean {
  return typeof part === 'object' && !!part && isPaymentFlowV2Request(part);
}

/**
 * The contribution of a signup for the V2 payment flow. It is paid when the
 * email address is confirmed, so only with a payment the member has set up
 * in the browser
 */
export class StartSignupContributionV2Dto implements StartContributionV2Data {
  @IsValidContributionAmount()
  amount!: number;

  @IsEnum(ContributionPeriod)
  period!: ContributionPeriod;

  @IsValidPayFee()
  payFee!: boolean;

  @ValidateNested()
  @Type(() => PaymentFlowParamsV2StripeDto)
  payment!: PaymentFlowParamsV2StripeDto;
}

/** The one-time payment of a signup for the V2 payment flow */
export class CreateSignupPaymentV2Dto implements CreatePaymentV2Data {
  @IsInt()
  @Min(1)
  amount!: number;

  @IsBoolean()
  payFee!: boolean;

  @ValidateNested()
  @Type(() => PaymentFlowParamsV2StripeDto)
  payment!: PaymentFlowParamsV2StripeDto;
}

export class StartSignupFlowDto {
  @IsOptional()
  @IsTrustedUrl()
  loginUrl?: string;

  /** Accepted for older clients, not used */
  @IsOptional()
  @IsString()
  setPasswordUrl?: string;

  /** Accepted for older clients, not used */
  @IsOptional()
  @IsString()
  confirmUrl?: string;

  @IsOptional()
  @IsTrustedUrl({ allowRelative: true })
  postConfirmUrl?: string;

  @IsEmail()
  email!: string;

  // A contribution with a payment object is for the V2 payment flow
  @Type((options) =>
    isPaymentFlowV2(options?.object.contribution)
      ? StartSignupContributionV2Dto
      : StartContributionDto
  )
  @ValidateNested()
  @IsOptional()
  contribution?: StartContributionDto | StartSignupContributionV2Dto;

  // A one-time payment with a payment object is for the V2 payment flow
  @Type((options) =>
    isPaymentFlowV2(options?.object.oneTimePayment)
      ? CreateSignupPaymentV2Dto
      : CreatePaymentDto
  )
  @ValidateNested()
  @IsOptional()
  oneTimePayment?: CreatePaymentDto | CreateSignupPaymentV2Dto;

  @Type(() => GetContactOriginDto)
  @ValidateNested()
  @IsOptional()
  origin?: GetContactOriginDto;

  @IsOptional()
  @IsEnum(NewsletterStatus)
  newsletterStatus?: NewsletterStatus;

  @IsOptional()
  @IsString({ each: true })
  newsletterGroups?: string[];

  @IsOptional()
  @IsString()
  firstname?: string;

  @IsOptional()
  @IsString()
  lastname?: string;
}

export class ConfirmSignupResultDto implements ConfirmSignupResult {
  @IsOptional()
  @IsString()
  postConfirmUrl!: string | null;

  @IsOptional()
  @IsString()
  paymentClientSecret?: string;

  @IsOptional()
  @IsIn(['expired', 'failed'])
  paymentError?: NonNullable<ConfirmSignupResult['paymentError']>;
}

export class CompleteSignupFlowDto extends CompletePaymentFlowDto {
  @IsOptional()
  @IsString()
  firstname?: string;

  @IsOptional()
  @IsString()
  lastname?: string;

  @IsOptional()
  @IsVatNumber()
  vatNumber?: string;
}
