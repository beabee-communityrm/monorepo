import {
  CreatePaymentV2Data,
  PaymentFlowParams,
  PaymentMethod,
  PaymentStatus,
  PaymentType,
} from '@beabee/beabee-common';

import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  NotEquals,
  ValidateNested,
} from 'class-validator';

import { GetExportQuery, GetPaginatedQuery } from '#api/dto/BaseDto';
import { GetContactDto } from '#api/dto/ContactDto';
import {
  PaymentFlowParamsV2Dto,
  paymentFlowParamsV2Type,
} from '#api/dto/PaymentFlowParamsV2Dto';

import { StartPaymentFlowDto } from './PaymentFlowDto.js';

export class CreatePaymentDto extends StartPaymentFlowDto {
  @IsInt()
  @Min(1)
  amount!: number;

  @IsBoolean()
  payFee!: boolean;

  @IsEnum(PaymentMethod)
  @NotEquals(PaymentMethod.Manual)
  paymentMethod!: PaymentFlowParams['paymentMethod'];
}

export class CreatePaymentV2Dto implements CreatePaymentV2Data {
  @IsInt()
  @Min(1)
  amount!: number;

  @IsBoolean()
  payFee!: boolean;

  @ValidateNested()
  @Type(() => Object, paymentFlowParamsV2Type)
  payment!: PaymentFlowParamsV2Dto;
}

export class GetPaymentDto {
  @IsString()
  id!: string;

  @IsNumber()
  amount!: number;

  @IsDate()
  chargeDate!: Date;

  @IsEnum(PaymentStatus)
  status!: PaymentStatus;

  @IsEnum(PaymentType)
  type!: PaymentType;

  @IsOptional()
  @ValidateNested()
  contact?: GetContactDto | null;
}

export enum GetPaymentWith {
  Contact = 'contact',
}

export class GetPaymentAggregationOptsDto extends GetExportQuery {}

export class GetPaymentOptsDto {
  @IsArray()
  @IsOptional()
  @IsEnum(GetPaymentWith, { each: true })
  with?: GetPaymentWith[];
}

export class ListPaymentsDto extends GetPaginatedQuery {
  @IsArray()
  @IsOptional()
  @IsEnum(GetPaymentWith, { each: true })
  with?: GetPaymentWith[];

  @IsIn(['amount', 'chargeDate'])
  sort?: string;
}

export class GetPaymentAggregationDto {
  @IsNumber()
  @IsOptional()
  sum!: number | null;

  @IsNumber()
  @IsOptional()
  average!: number | null;
}

export interface ExportPaymentDto {
  Id: string;
  Amount: number;
  ChargeDate: string;
  Status: PaymentStatus;
  Type: PaymentType;
  SubscriptionId: string;
  ContactId: string;
  ContactEmail: string;
  ContactFirstName: string;
  ContactLastName: string;
}
