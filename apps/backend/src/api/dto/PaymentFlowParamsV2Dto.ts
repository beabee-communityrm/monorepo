import {
  PaymentFlowParamsV2GoCardless,
  PaymentFlowParamsV2Manual,
  PaymentFlowParamsV2Stripe,
  PaymentMethod,
  StripePaymentMethod,
  stripePaymentMethods,
} from '@beabee/beabee-common';

import { TypeOptions } from 'class-transformer';
import { Equals, IsIn, IsOptional, IsString } from 'class-validator';

import IsTrustedUrl from '#api/validators/IsTrustedUrl';
import IsVatNumber from '#api/validators/IsVatNumber';

export class PaymentFlowParamsV2GoCardlessDto implements PaymentFlowParamsV2GoCardless {
  @Equals(PaymentMethod.GoCardlessDirectDebit)
  method!: PaymentMethod.GoCardlessDirectDebit;

  @IsTrustedUrl()
  returnUrl!: string;
}

export class PaymentFlowParamsV2ManualDto implements PaymentFlowParamsV2Manual {
  @Equals(PaymentMethod.Manual)
  method!: PaymentMethod.Manual;

  @IsOptional()
  @IsString()
  source?: string;

  @IsOptional()
  @IsString()
  reference?: string;
}

export class PaymentFlowParamsV2StripeDto implements PaymentFlowParamsV2Stripe {
  @IsIn(stripePaymentMethods)
  method!: StripePaymentMethod;

  @IsString()
  token!: string;

  @IsOptional()
  @IsVatNumber()
  vatNumber?: string;
}

export type PaymentFlowParamsV2Dto =
  | PaymentFlowParamsV2GoCardlessDto
  | PaymentFlowParamsV2ManualDto
  | PaymentFlowParamsV2StripeDto;

/** Picks the DTO of a payment flow's params by the method they name */
export const paymentFlowParamsV2Type: TypeOptions = {
  discriminator: {
    property: 'method',
    subTypes: [
      {
        value: PaymentFlowParamsV2GoCardlessDto,
        name: PaymentMethod.GoCardlessDirectDebit,
      },
      { value: PaymentFlowParamsV2ManualDto, name: PaymentMethod.Manual },
      ...stripePaymentMethods.map((name) => ({
        value: PaymentFlowParamsV2StripeDto,
        name,
      })),
    ],
  },
  keepDiscriminatorProperty: true,
};
