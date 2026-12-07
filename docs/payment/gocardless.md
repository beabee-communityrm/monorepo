# GoCardless

How the provider-specific steps of [contributions and payments](./README.md)
are done at GoCardless.

## Account

The account holds the GoCardless customer and the direct debit mandate, which
is the saved payment method. Setting up a mandate creates a new customer at
GoCardless each time, and the account then points at the new one. GoCardless
takes no one-time donations.

## Starting a contribution

The mandate is set up on GoCardless's own pages. The subscription is created
when the member returns, and its first payment is collected by direct debit
days later, so the request never learns whether that payment succeeded.

```mermaid
sequenceDiagram
    participant B as Browser
    participant BE as beabee
    participant GC as GoCardless

    B->>BE: POST /contact/me/contribution (amount, period)
    BE->>GC: create redirect flow
    BE-->>B: redirect URL
    B->>GC: enter bank details on GoCardless's page
    GC-->>B: redirect back with the redirect flow ID
    B->>BE: POST /contact/me/contribution/complete (redirect flow ID)
    BE->>GC: complete the redirect flow
    GC-->>BE: customer and mandate
    BE->>GC: create the subscription
    BE-->>B: the contribution
    GC->>BE: webhook, days later: payment confirmed or failed
    Note over BE: payment stored, membership extended or removed
```

A start is refused while the contact has a subscription with a payment that
is still being collected, because replacing the mandate then can charge the
member twice.

GoCardless sends the member back to the `returnUrl` of the payment object
`{ "method": "gc_direct-debit", "returnUrl": "…" }`, or to the `completeUrl`
of a request without one, with the redirect flow ID in `redirect_flow_id`.

**A mandate that a payment object set up is cancelled again if it ends up
unused**: the request is refused when the member returns, or the subscription
cannot be created. The account forgets the mandate first, so that the webhook
for its cancellation finds nothing to act on. The customer stays.

## Changing the amount or the period

**The difference to pay** is the difference between the new and the old
monthly amount, times the whole months until the Renewal Date. A difference
under 1.00 is not charged.

| Change                                 | What GoCardless is told                        | Ends as     |
| -------------------------------------- | ---------------------------------------------- | ----------- |
| Nothing to pay                         | New amount on the subscription                 | Applies now |
| Difference to pay, member pays now     | New amount, and a one-off payment for the rest | Applies now |
| Difference to pay, member does not pay | New amount on the subscription                 | Next Amount |
| Decrease                               | New amount on the subscription                 | Next Amount |

GoCardless changes the amount of a subscription but not its period. A change
of period cancels the subscription and creates a new one that first charges
on the Renewal Date. GoCardless allows ten amount changes per subscription.

A change of amount on a monthly contribution is allowed while a payment is
being collected. Any other change is refused until the payment is through,
because it can charge the member twice.

## Changing the payment method

The new mandate is set up on GoCardless's pages, as at a start. A subscription
belongs to its mandate, so it cannot simply follow the new one:

1. The account records the new customer and mandate.
2. The old mandate is cancelled, which also cancels its subscription.
3. A new subscription is created on the new mandate with the same amount and
   period. It first charges on the Renewal Date.

The change is refused while a payment is being collected.

## Cancelling

The mandate and the subscription are both cancelled. The customer stays.

GoCardless reports a subscription as cancelled when its mandate ends, for
example because the bank or the member cancelled the direct debit.

## One-time donations

Not taken. A contact whose contribution is collected by GoCardless can donate
through a provider that takes them.

## Renewals and failed payments

A payment is a GoCardless payment and keeps its ID. It is found through its
mandate: a payment on a mandate that no account holds is ignored. Every
payment is stored as a recurring one.

| GoCardless reports          | What beabee does                                                                                            |
| --------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Payment confirmed           | Fetches and stores the payment, extends the membership, applies a matching Next Amount                      |
| Payment failed or cancelled | Fetches and stores the payment, cuts the membership back, see [Membership dates](#membership-dates)         |
| Payment paid out            | Sets the status only. These arrive by the thousand, and fetching each one runs into GoCardless's rate limit |
| Any other payment event     | Fetches and stores the payment                                                                              |
| Refund                      | Fetches and stores the payment, adds "payment refunded" to the activity                                     |

| GoCardless status                    | Payment status |
| ------------------------------------ | -------------- |
| `pending_customer_approval`          | Draft          |
| `pending_submission`, `submitted`    | Pending        |
| `confirmed`, `paid_out`              | Successful     |
| `failed`, `customer_approval_denied` | Failed         |
| `cancelled`, `charged_back`          | Cancelled      |

Only payments of a subscription change the membership.

## Changes made at GoCardless

| GoCardless reports                                  | What beabee does                    |
| --------------------------------------------------- | ----------------------------------- |
| Subscription cancelled, finished or approval denied | Cancels the contribution            |
| Mandate cancelled, failed or expired                | Clears the mandate from the account |

GoCardless does not report a removed customer.

## Membership dates

GoCardless reports no end of a paid period, only the date of the next charge.

| When                                      | Expiry date written                        | Plus 14 days |
| ----------------------------------------- | ------------------------------------------ | ------------ |
| Contribution started or changed           | Date of the next renewal charge            | No           |
| Payment confirmed                         | Date of the next charge                    | Yes          |
| Payment confirmed, subscription cancelled | The payment's charge date plus one period  | No           |
| Payment failed                            | Last confirmed charge date plus one period | No           |

The date written at the start is provisional: the first confirmed payment
rewrites it with the 14 days, and until then the Renewal Date is two weeks too
early. A payment on a cancelled subscription and a failed payment get no 14
days because no payment is on its way.

A failed payment sets the date, where every other row only moves it later. A
failed payment with no confirmed payment before it removes the membership.

## Operations

The reconcile command does not work with GoCardless.
