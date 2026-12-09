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
