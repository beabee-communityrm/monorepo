import { PaymentMethod } from '@beabee/beabee-common';

import { Column, Entity, Index, ManyToOne, PrimaryColumn } from 'typeorm';

import type { PaymentProviderName } from '#type/payment-provider-name';

import { type Contact } from './index.js';

/** A contact's identity at one payment provider */
@Entity()
@Index(['contactId'], { unique: true, where: '"method" IS NOT NULL' })
export class ContactPaymentAccount {
  @PrimaryColumn()
  contactId!: string;
  @ManyToOne('Contact')
  contact!: Contact;

  @PrimaryColumn({ type: String })
  provider!: PaymentProviderName;

  /** A manual account keeps the payment reference here */
  @Column({ type: String, nullable: true })
  customerId!: string | null;

  /** A manual account keeps the payment source here */
  @Column({ type: String, nullable: true })
  mandateId!: string | null;

  /**
   * The kind of payment method saved with this account. Only one of a
   * contact's accounts has one, the code that picks a contact's provider
   * relies on it
   */
  @Column({ type: String, nullable: true })
  method!: PaymentMethod | null;
}
