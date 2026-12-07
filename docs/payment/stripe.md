# Stripe

How the provider-specific steps of [contributions and payments](./README.md)
are done at Stripe.

## Account

The account holds the Stripe customer and the saved payment method. A
subscription charges the payment method set on it, which is the saved one. A
payment method saved with a SetupIntent is also the customer's default payment
method, one that came with a token is not. The payment methods are card, SEPA
direct debit, BACS direct debit, PayPal and iDEAL. iDEAL cannot be charged
again, so a contribution set up with iDEAL is collected through the SEPA
direct debit that Stripe derives from it.

Stripe is the only provider that takes one-time donations.

The customer of a contact who has only donated is not looked after: a change
of email address is not passed on, and deleting the contact does not delete
the customer.

**A Stripe object is ours only if it links to our rows.** A Stripe account can
be shared with other integrations, so events and listings are matched by
customer, subscription or payment ID and everything else is ignored.

## Starting a contribution

A contribution starts in one of two ways: with a SetupIntent, in two requests,
or [with a token](#starting-a-contribution-with-a-token), in one. This section
is the first.

The payment method is saved with a SetupIntent, which charges nothing. The
subscription is created afterwards and takes the first payment, and for a
contact who is charged at once the result is known in the same request.

```mermaid
sequenceDiagram
    participant B as Browser
    participant BE as beabee
    participant S as Stripe

    B->>BE: POST /contact/me/contribution (amount, period, payment method)
    BE->>S: create SetupIntent
    BE-->>B: client secret
    B->>S: confirm SetupIntent with the payment details
    Note over S: payment method saved, nothing charged
    B->>BE: POST /contact/me/contribution/complete (SetupIntent ID)
    BE->>S: attach the payment method to the customer, make it the default
    BE->>S: create the subscription
    S-->>BE: subscription and its first payment
    alt first payment succeeded
        BE-->>B: the contribution
    else declined
        BE->>S: delete the subscription
        BE-->>B: 400 payment-failed
    else needs authentication
        BE-->>B: 400 payment-requires-action (client secret)
        B->>S: authenticate the payment
    end
    S->>BE: webhook: invoice paid
    Note over BE: payment stored, membership extended
```

**What each outcome leaves behind.**

| Outcome              | Contribution           | Account                   | Membership                   |
| -------------------- | ---------------------- | ------------------------- | ---------------------------- |
| Payment succeeded    | Automatic, with amount | Customer and saved method | Granted                      |
| Payment declined     | Not started            | Customer and saved method | Unchanged                    |
| Needs authentication | Automatic, with amount | Customer and saved method | Granted                      |
| Never authenticated  | Automatic, with amount | Customer and saved method | Removed after about 23 hours |

The payment method is saved before it is charged, which is why a declined
first payment leaves a saved payment method behind.

A payment that needs authentication grants the membership before any money
has moved. If the member never completes it, Stripe gives up on the
subscription after about 23 hours; beabee then removes the membership and the
subscription and sends the "contribution didn't start" email. The contribution
keeps Stripe as its provider and keeps its amount.

**A manual contributor who is a member** gets a subscription on their previous
amount first, starting on the Renewal Date, which is then changed to the new
amount. That lets Stripe work out a prorated charge for the difference.

## Starting a contribution with a token

The browser collects the payment details into a confirmation token and sends
it in a payment object, `{ "method": "s_card", "token": "…" }`. The methods are
card, SEPA direct debit and PayPal. The subscription is created first and the
token pays its first invoice, so the payment method is only saved once it has
been charged or set up.

```mermaid
sequenceDiagram
    participant B as Browser
    participant BE as beabee
    participant S as Stripe

    B->>S: create a confirmation token from the payment details
    B->>BE: POST /contact/me/contribution (amount, period, payment object)
    BE->>S: retrieve the token
    Note over BE: token checked and recorded as used
    BE->>S: create the customer if there is none, copy the billing address
    BE->>S: create the subscription, incomplete
    BE->>S: confirm its first payment with the token
    alt first payment succeeded
        BE-->>B: the contribution
    else declined
        BE->>S: cancel the subscription
        BE-->>B: 400 payment-failed
    else needs authentication
        BE-->>B: 400 payment-requires-action (client secret)
        B->>S: authenticate the payment
    end
    S->>BE: webhook: invoice paid
    Note over BE: payment stored, membership extended
```

**The token is checked before anything is written.** It has to be for the
payment method the request names, save the payment method for later charges,
and return to a trusted origin if it names a return URL. A token that does not
fit, or that has expired, is a validation error. A token starts one payment
only: a second request
with it, or a token that was already confirmed elsewhere, is answered with
`payment-failed` and the code `confirmation_token_used`. That also holds for a
token whose payment was declined.

**What each outcome leaves behind.**

| Outcome              | Contribution           | Account                   | Membership                   |
| -------------------- | ---------------------- | ------------------------- | ---------------------------- |
| Payment succeeded    | Automatic, with amount | Customer and saved method | Granted                      |
| Payment declined     | Unchanged              | Customer, nothing else    | Unchanged                    |
| Needs authentication | Automatic, with amount | Customer and saved method | Granted                      |
| Never authenticated  | Automatic, with amount | Customer, method cleared  | Removed after about 23 hours |

The subscription names the payment method types it accepts and saves the
payment method on itself, so it is the subscription's payment method and not
the customer's default.

**A member is first charged on the Renewal Date**, so the subscription has no
first invoice. Stripe prepares a SetupIntent for it instead, which the token
confirms. If the member never authenticates it, Stripe keeps the subscription
without a payment method. The nightly `database clean` cancels such a
subscription a day after its start, clears it and the payment method, and
sends the "contribution didn't start" email. The membership the contact
already had stays.

**A contact with a subscription that is not collecting**, one that is
incomplete or whose membership has run out, gets a new subscription. The
previous one is cancelled and its payment method detached once the new one is
stored.

**A member whose subscription pays for the membership** keeps it. The token
replaces the payment method as described under
[changing the payment method](#changing-the-payment-method), and the amount
and period are then changed without charging the difference. If the new
payment method needs authentication, nothing changes until the member has
authenticated it: then the payment method is replaced and the amount and
period are changed, as they would have been at the request. If no subscription
pays for the membership any more by then, only the payment method is replaced.

## Changing the amount or the period

**The difference to pay** is worked out by Stripe for the whole months left in
the current period. A difference under 1.00 is not charged.

| Change                                 | What Stripe is told                                   | Ends as     |
| -------------------------------------- | ----------------------------------------------------- | ----------- |
| Nothing to pay                         | New price from the next period                        | Applies now |
| Difference to pay, member pays now     | New price now, invoice for the difference             | Applies now |
| Difference to pay, member does not pay | Schedule that switches the price when the period ends | Next Amount |
| Decrease of an annual contribution     | Schedule that switches the price when the period ends | Next Amount |

A change from monthly to annual has nothing to pay. The subscription is put on
a trial until the current month ends, so the annual period starts then and not
on the day of the change.

**Paying the difference by card or PayPal.** The new price only takes effect
once the invoice for the difference is paid. Until then Stripe holds the
change as a pending update and beabee records a Next Amount marked as pending.

| Payment for the difference | Response                                    | Contribution         |
| -------------------------- | ------------------------------------------- | -------------------- |
| Succeeded                  | The contribution                            | New amount           |
| Needs authentication       | 400 payment-requires-action (client secret) | Next Amount, pending |
| Declined                   | The contribution, with no error             | Next Amount, pending |

When the member authenticates the payment, Stripe applies the update and
beabee moves the Next Amount to the amount. If the payment is never completed,
Stripe drops the update after about 23 hours and voids the invoice. beabee is
not told in a way it handles, so the Next Amount stays recorded as pending.

**Paying the difference by direct debit.** The price changes at once and the
invoice is collected by debit.

## Changing the payment method

The new payment method is saved with a SetupIntent, as at a start. It is
attached to the customer and made the default, the customer's address is
replaced with the billing address entered with it, and the previous payment
method is detached.

The subscription is set to charge the new payment method, so the next renewal
goes to it.

**With a token** the change is one request, `PUT /contact/:id/payment-method`
with a payment object. The token is checked as at a start, the customer's
address is replaced with its billing address, and beabee confirms a
SetupIntent with it that is marked as a replacement and names the payment
flow of the request.

| Setup                | Response                                    | Saved payment method                   |
| -------------------- | ------------------------------------------- | -------------------------------------- |
| Succeeded            | The contribution                            | The new one, previous one detached     |
| Declined             | 400 payment-failed                          | Unchanged                              |
| Needs authentication | 400 payment-requires-action (client secret) | Unchanged until the member has done it |

When the member authenticates, Stripe reports the SetupIntent as succeeded and
beabee finishes what the payment flow was started for. If they never do,
nothing changes. Stripe reports every such SetupIntent, also one that succeeded
at the request: a payment flow is finished once, by whichever comes first.

A payment method of a different kind, such as SEPA direct debit in place of a
card, is a switch as described on the main page. The customer stays the same.

## Cancelling

The payment method is detached from the customer and the subscription is
cancelled at once, not at the end of the period. The customer stays.

Stripe cancels a subscription by itself in two cases. When its retries of a
failed payment are used up, if the Stripe account is set to cancel then;
beabee tells the contact with the payment-failed email. And when the customer
is deleted.

## One-time donations

The payment method is saved with a SetupIntent and attached to the customer.
The donation is an invoice with one item, which beabee asks Stripe to pay
straight away with that payment method. The invoice is marked as a one-time
donation, which is how the webhooks recognise it.

| Result               | Response           | Afterwards                                             |
| -------------------- | ------------------ | ------------------------------------------------------ |
| Paid                 | 204                | Donation email when Stripe reports the invoice as paid |
| Declined             | 400 payment-failed | Invoice marked uncollectible, failed-donation email    |
| Needs authentication | 400 payment-failed | Invoice marked uncollectible, failed-donation email    |

A failed invoice is marked uncollectible so that Stripe does not retry it.

The payment method is attached to the customer only for this invoice. beabee
detaches it once the invoice is paid, voided or uncollectible, and never makes
it the customer's default.

## One-time donations with a token

The donation is one request: `POST /contact/:id/payment` with the amount and a
payment object, as at a
[start with a token](#starting-a-contribution-with-a-token). The token is
checked the same way, except that it must not save the payment method. The
customer is created if there is none, and its address is replaced with the
token's billing address.

The donation is an invoice with one item that accepts only the payment method
type the request names. beabee confirms its payment with the token. The
invoice carries its own mark, which tells the webhooks that a token pays it.

| Result               | Response                                    | Afterwards                                                         |
| -------------------- | ------------------------------------------- | ------------------------------------------------------------------ |
| Paid                 | 204                                         | Donation email when Stripe reports the invoice as paid             |
| Declined             | 400 payment-failed                          | Invoice marked uncollectible, no email: the donor saw it fail      |
| Needs authentication | 400 payment-requires-action (client secret) | The payment stays pending until the donor has authenticated it     |
| Never authenticated  |                                             | Invoice voided a day later, failed-donation email, see below       |
| Debit accepted       | 204                                         | The payment stays pending until Stripe reports the debit's outcome |

**Nothing is saved.** The payment method is never attached to the customer,
and the contribution and its saved payment method stay as they are.

**A donation that waits for authentication** is settled by the donor or by the
nightly `database clean`. A challenge the donor fails is reported as a failed
payment and marks the invoice uncollectible, like a decline. If they never
answer it, the clean voids the invoice a day after the request and sends the
failed-donation email. It voids because an uncollectible invoice could still
be paid by a late authentication.

**A SEPA direct debit** is answered as soon as Stripe has accepted it. A debit
that fails afterwards marks the invoice uncollectible without an email.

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

A payment that waits for the member's authentication has not failed:
`invoice.payment_failed` is ignored for it, unless it is a one-time donation
that charges a saved payment method, which nobody is asked to authenticate.

Refunds made in Stripe are not recorded.

## Changes made at Stripe

| Stripe reports                                       | What beabee does                                                                                                     |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `customer.subscription.deleted`                      | Cancels the contribution                                                                                             |
| `customer.subscription.updated`, never started       | Removes the membership, clears the subscription, sends the "contribution didn't start" email                         |
| `customer.subscription.updated`, pending update gone | Applies or clears a pending Next Amount                                                                              |
| `payment_method.detached`                            | Clears the payment method if it is the saved one                                                                     |
| `setup_intent.succeeded`, marked as a replacement    | Finishes the payment flow it names, or without one replaces the saved payment method, if the customer is one of ours |
| `customer.deleted`                                   | Removes the account                                                                                                  |

Deleting a customer in Stripe also cancels its subscriptions, so the
contribution is cancelled by the report that follows.

A subscription that never started also clears the saved payment method if it
was never attached to the customer, which is the case for one that came with a
token and was not authenticated.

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
