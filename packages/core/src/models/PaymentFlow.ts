import { PaymentFlowParams, PaymentFlowParamsV2 } from '@beabee/beabee-common';

import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { PaymentFlowForm } from '#type/index';

@Entity()
export class PaymentFlow<
  TParams extends PaymentFlowParams | PaymentFlowParamsV2 = PaymentFlowParams,
> {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @CreateDateColumn()
  date!: Date;

  @Column()
  paymentFlowId!: string;

  /**
   * What the flow was started with. The shape tells whose flow it is:
   * PaymentFlowService's or PaymentFlowServiceV2's
   */
  @Column({ type: 'jsonb' })
  params!: TParams;

  @Column({ type: 'jsonb' })
  form!: PaymentFlowForm;

  @Column({ default: false })
  processing!: boolean;
}
