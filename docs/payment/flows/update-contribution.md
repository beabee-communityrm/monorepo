# Changing the amount or the period

A contact who is logged in changes the amount or the period of a contribution
that is paid by card through Stripe. This page follows that change through
every part of beabee it touches. It is one request and involves no payment
details: the change uses the saved card.

A change ends in one of two ways. It **applies now**: the contribution records
the new amount straight away. Or it becomes the **Next Amount**: the
contribution keeps its amount and records the new one beside it, to be applied
when the renewal that carries it is paid.

What decides between the two is whether the rest of the current period has to
be paid for at the new amount. A monthly contribution has nothing left to pay
for. An annual one has the difference for the whole months that remain, and
the member chooses whether to pay it now.

[Contributions and payments](../README.md) explains what a contribution is.
What a provider is told for each kind of change is in its document:
[Stripe](../stripe.md#changing-the-amount-or-the-period),
[GoCardless](../gocardless.md#changing-the-amount-or-the-period).

Observed in runs against Stripe in test mode: a monthly and an annual
contribution changed in both directions; the difference paid, declined,
needing authentication and not paid; a change by a contact without a
subscription; and the renewal after a change, reached by moving a Stripe test
clock forward. A statement marked "from the code" was not seen in a run, see
[Flows](../README.md#flows).

## Sequence

The arrows into the database name the table and the fields a step writes. The
numbered lines are the steps the rest of the page refers to. Step 1 branches
twice: on what the change needs at Stripe, and on how it ends. The events of
steps 2 and 3 are the ones beabee handles, in the order Stripe created them.
An `invoice.updated` that changes nothing and the
`customer.subscription.updated` of a renewal are left out. `activity_event`
appears only where an entry is all an event causes.

```mermaid
sequenceDiagram
    participant B as Browser
    box beabee
        participant A as API app
        participant D as Database
        participant W as Webhook app
    end
    participant S as Stripe

    Note over B,S: 1. The contact asks for the change
    B->>A: PATCH /contact/me/contribution (amount, period, payFee, prorate)
    alt no saved card, or annual to monthly as a member
        A-->>B: 400 cant-update-contribution
    else no subscription that pays for a membership
        A->>S: cancel the subscription, if there is one
        A->>S: create subscription, charged as at a start
    else nothing to pay for the rest of the period
        A->>S: update subscription: new price<br/>from the end of the period
    else a difference to pay, and the member pays it now
        A->>S: update subscription: new price once<br/>the invoice for the difference is paid
    else a difference the member does not pay, or a decrease
        A->>S: create schedule: new price<br/>from the end of the period
    end
    alt applies now: new subscription, nothing to pay, or difference paid
        A->>D: contact_contribution: provider, period, monthlyAmount, payFee,<br/>subscriptionId if new, nextAmount and cancelledAt cleared
        A->>D: contact_role: member until<br/>period end plus grace period
        A-->>B: 200, the contribution<br/>new subscription needs authentication: 400 payment-requires-action
    else Next Amount: scheduled, or difference not paid
        A->>D: contact_contribution: period, payFee, nextAmount,<br/>marked pending if the difference is not paid
        A-->>B: 200, the contribution with both amounts<br/>difference needs authentication: 400 payment-requires-action
    else new subscription declined
        A->>S: cancel subscription
        A-->>B: 400 payment-failed
    end
    Note over B,S: 2. Stripe reports what the change did
    alt nothing to pay, or difference paid
        S->>W: invoice.created
        W->>D: payment: successful, type prorated,<br/>amount 0 or the difference
        S->>W: invoice.paid
        W->>D: contact_role: the same date again
        S->>W: customer.subscription.updated
        Note over W: nothing written
    else difference not paid
        S->>W: invoice.created
        W->>D: payment: pending, type prorated
        S->>W: invoice.payment_failed
        W->>D: activity_event: contact.payment.failed
        S->>W: customer.subscription.updated
        Note over W: nothing written
    else scheduled
        S->>W: customer.subscription.updated
        Note over W: nothing written
    else new subscription
        Note over W,S: the events of a start
    end
    Note over B,S: 3. The next renewal, on the Renewal Date
    S->>W: invoice.created
    W->>D: payment: draft, the new amount
    S->>W: invoice.updated, about an hour later
    W->>D: payment: successful
    S->>W: invoice.paid
    W->>D: contact_role: member until the new<br/>period end plus grace period
    opt the payment equals the Next Amount
        W->>D: contact_contribution: monthlyAmount,<br/>nextAmount cleared
    end
```

Every change that is not refused adds a `contact.contribution.updated` entry
to `activity_event`, which records whether the change applied now. No email is
sent, by the request or by an event.

**Refused.** A contact without a saved card cannot change a contribution. That
includes a contact who cancelled, because cancelling removes the card. A
member cannot go from annual to monthly: the year is paid in advance, and
beabee has no rule for what happens to the months that remain. Nothing is
written.

**A new subscription** is created when no subscription pays for a membership.
It is a start on the saved card, see
[Starting a contribution](./start-contribution.md), and the events of step 2
are those of a start. Four contacts were seen to take this path:

- A contact whose start was declined and who then saved a working card. The
  subscription is charged at once and the request grants the membership. With
  the declined card still saved, the change is declined too and stores
  nothing.
- A member who cancelled and then saved a card again. The subscription is
  created without a charge and first bills on the Renewal Date. The change
  clears `cancelledAt`.
- A member whose first payment was never authenticated. Stripe refuses to
  change such a subscription (from the code), so it is cancelled and its
  replacement is charged at once. That payment needed authentication again:
  the request
  answered 400 with a `clientSecret`, and the contribution recorded the new
  amount and the new subscription.
- A contact whose membership has run out while the subscription still exists.
  The subscription is cancelled at Stripe and its replacement is charged at
  once. No email is sent for that cancellation and the contribution is not
  marked as cancelled. The expiry date was set in the database for this run.

**Nothing to pay.** Every change of a monthly contribution takes this path: an
increase, a decrease, a change to annual, and the fee option. So does an
annual increase whose difference is under 1.00. Stripe puts the subscription
on a trial until the current period ends and issues an invoice for 0, which
beabee stores as a payment of 0. The new price is first charged on the Renewal
Date. For a change to annual, the year starts then.

**The difference** is for the whole months left in the year. On the first day
of an annual contribution of 60, an increase to 120 costs 55: eleven months.

**Difference paid.** The contribution records the new amount at once. The
payment for the difference is a second payment row, of type `prorated`.

**Difference not paid.** The card is declined, or the payment needs
authentication. Stripe holds the change as a pending update, and the
contribution keeps its amount and records a Next Amount marked as pending. A
declined payment answers 200 with no error. One that needs authentication
answers 400 with a `clientSecret`, and the browser authenticates the payment
with it. A completed authentication was not run, see
[Stripe](../stripe.md#changing-the-amount-or-the-period).

**Scheduled.** The member did not choose to pay the difference, or the change
is a decrease. Stripe is given a schedule that switches the price when the
period ends, and step 3 applies the Next Amount. A decrease is never refunded:
it is scheduled also when the member chose to pay now.

**A second change** replaces a Next Amount. An increase from 60 to 120 was
scheduled and then changed to 180 with the difference paid now: the schedule
was released, 110 was charged, and `nextAmount` was cleared.

## If a step does not finish

| Stops after                          | What is left                                       | What clears it                                                                                                                                                                                                                                   |
| ------------------------------------ | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Step 1, before step 2                | No payment row for the invoice of the change       | The webhook. Stripe repeats an event the webhook app did not accept                                                                                                                                                                              |
| Step 1, the difference is never paid | A Next Amount marked as pending, a pending payment | After about a day Stripe drops the change and voids the invoice, and the webhook app sets the payment to cancelled. Stripe reports the expiry with an event beabee does not handle, so `nextAmount` stays, marked as pending, until a new change |
| Step 1, before step 3                | A Next Amount                                      | The renewal, if its amount equals the Next Amount                                                                                                                                                                                                |
