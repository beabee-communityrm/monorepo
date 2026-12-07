import {
  ContributionPeriod,
  ContributionType,
  getActualAmount,
} from '@beabee/beabee-common';

import { Column, Entity, JoinColumn, OneToOne, PrimaryColumn } from 'typeorm';

import { PaymentProviderName } from '#type/payment-provider-name';

import { type Contact } from './index.js';

@Entity()
export class ContactContribution {
  @PrimaryColumn()
  contactId!: string;
  @OneToOne('Contact', 'contribution')
  @JoinColumn()
  contact!: Contact;

  /** The provider that collects the contribution, null without one */
  @Column({ type: String, nullable: true })
  provider!: PaymentProviderName | null;

  @Column({ type: String, nullable: true })
  period!: ContributionPeriod | null;

  @Column({ type: 'real', nullable: true })
  monthlyAmount!: number | null;

  @Column({ type: String, nullable: true })
  subscriptionId!: string | null;

  @Column({ type: Boolean, nullable: true })
  payFee!: boolean | null;

  /** pending marks an amount waiting for a payment to be authenticated */
  @Column({ type: 'jsonb', nullable: true })
  nextAmount!: { chargeable: number; monthly: number; pending?: true } | null;

  @Column({ type: Date, nullable: true })
  cancelledAt!: Date | null;

  get type(): ContributionType {
    switch (this.provider) {
      case null:
        return ContributionType.None;
      case PaymentProviderName.Manual:
        return ContributionType.Manual;
      default:
        return ContributionType.Automatic;
    }
  }

  get amount(): number | null {
    return this.monthlyAmount === null
      ? null
      : getActualAmount(this.monthlyAmount, this.period!);
  }
}
