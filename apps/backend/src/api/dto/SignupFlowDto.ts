import { ConfirmSignupResult, NewsletterStatus } from '@beabee/beabee-common';

import { Type } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

import { GetContactOriginDto } from '#api/dto/ContactOriginDto';
import {
  StartContributionDto,
  StartContributionV2Dto,
} from '#api/dto/ContributionDto';
import { isPaymentFlowV2Request } from '#api/utils/payment-flow';
import IsTrustedUrl from '#api/validators/IsTrustedUrl';
import IsVatNumber from '#api/validators/IsVatNumber';

import { CreatePaymentDto, CreatePaymentV2Dto } from './PaymentDto.js';
import { CompletePaymentFlowDto } from './PaymentFlowDto.js';

/** Whether a part of a signup request is for the V2 payment flow */
function isPaymentFlowV2(part: unknown): boolean {
  return typeof part === 'object' && !!part && isPaymentFlowV2Request(part);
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
      ? StartContributionV2Dto
      : StartContributionDto
  )
  @ValidateNested()
  @IsOptional()
  contribution?: StartContributionDto | StartContributionV2Dto;

  // A one-time payment with a payment object is for the V2 payment flow
  @Type((options) =>
    isPaymentFlowV2(options?.object.oneTimePayment)
      ? CreatePaymentV2Dto
      : CreatePaymentDto
  )
  @ValidateNested()
  @IsOptional()
  oneTimePayment?: CreatePaymentDto | CreatePaymentV2Dto;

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
