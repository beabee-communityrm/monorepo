# Stripe

What is particular to Stripe in [contributions and payments](./README.md) and
has no place on a flow page. The flows themselves are followed through Stripe
on the [flow pages](./README.md#flows).

## Account

The account holds the Stripe customer and the saved payment method, which is
also the customer's default payment method. The payment methods are card, SEPA
direct debit, BACS direct debit, PayPal and iDEAL. iDEAL cannot be charged
again, so a contribution set up with iDEAL is collected through the SEPA
direct debit that Stripe derives from it.

Stripe is the only provider that takes one-time contributions.

The customer of a contact who has only made one-time contributions is not
looked after: a change of email address is not passed on, and deleting the
contact does not delete the customer.

**A Stripe object is ours only if it links to our rows.** A Stripe account can
be shared with other integrations, so events and listings are matched by
customer, subscription or payment ID and everything else is ignored.

## Renewals and failed payments

A payment is a Stripe invoice. Its ID is the payment's ID in beabee, and its
date is the day the invoice was created.

| Stripe reports                 | What beabee does                                                                                                              |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `invoice.created`              | Stores the payment. Brings the tax rate of a draft renewal invoice, and of its subscription, in line with the current setting |
| `invoice.updated`              | Updates the payment                                                                                                           |
| `invoice.paid`                 | Extends the membership, applies a matching Next Amount, adds "payment successful" to the activity                             |
| `invoice.payment_failed`       | Adds "payment failed" to the activity. Nothing else for a renewal                                                             |
| `invoice.voided`               | Adds "payment cancelled" to the activity                                                                                      |
| `invoice.marked_uncollectible` | Adds "payment failed" to the activity                                                                                         |

| Invoice status  | Payment status |
| --------------- | -------------- |
| `draft`         | Draft          |
| `open`          | Pending        |
| `paid`          | Successful     |
| `void`          | Cancelled      |
| `uncollectible` | Failed         |

Stripe retries a failed renewal on its own schedule. beabee does nothing until
Stripe cancels the subscription.

Refunds made in Stripe are not recorded.

## Changes made at Stripe

| Stripe reports                                       | What beabee does                                                                             |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `customer.subscription.deleted`                      | Cancels the contribution                                                                     |
| `customer.subscription.updated`, never started       | Removes the membership, clears the subscription, sends the "contribution didn't start" email |
| `customer.subscription.updated`, pending update gone | Applies or clears a pending Next Amount                                                      |
| `payment_method.detached`                            | Clears the payment method if it is the saved one                                             |
| `customer.deleted`                                   | Removes the account                                                                          |

Deleting a customer in Stripe also cancels its subscriptions, so the
contribution is cancelled by the report that follows.

## Membership dates

| When                            | Expiry date written                      | Plus 14 days |
| ------------------------------- | ---------------------------------------- | ------------ |
| Contribution started or changed | End of the subscription's current period | Yes          |
| Payment confirmed               | End of the period the payment covers     | Yes          |

A failed payment writes nothing: the membership runs out on the date the last
payment wrote.

## Operations

The reconcile command works with Stripe. Missing payments are only created for
customers that belong to one of our accounts.
