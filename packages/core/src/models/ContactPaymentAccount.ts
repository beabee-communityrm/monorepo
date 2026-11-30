import { PaymentMethod } from '@beabee/beabee-common';

import { Column, Entity, ManyToOne, PrimaryColumn } from 'typeorm';

import type { PaymentProviderName } from '#type/payment-provider-name';

import { type Contact } from './index.js';

/** A contact's identity at one payment provider */
@Entity()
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

  /** Only one of a contact's accounts has a saved payment method */
  @Column({ type: String, nullable: true })
  method!: PaymentMethod | null;
}
