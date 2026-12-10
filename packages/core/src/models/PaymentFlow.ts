import { PaymentFlowParams, PaymentInput } from '@beabee/beabee-common';

import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { PaymentFlowForm } from '#type/index';

@Entity()
export class PaymentFlow<
  TParams extends PaymentFlowParams | PaymentInput = PaymentFlowParams,
> {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @CreateDateColumn()
  date!: Date;

  @Column()
  paymentFlowId!: string;

  /**
   * What the flow was started with. A payment object marks a payment that
   * PaymentService.startPayment started and completePayment finishes
   */
  @Column({ type: 'jsonb' })
  params!: TParams;

  @Column({ type: 'jsonb' })
  form!: PaymentFlowForm;

  @Column({ default: false })
  processing!: boolean;
}
