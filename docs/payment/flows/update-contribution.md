# Changing the amount or the period

A contact who is logged in changes the amount or the period of a recurring
contribution that is paid by card through Stripe. This page follows that
change through every part of beabee it touches. It is one request and involves
no payment details: the change uses the saved card.

A change ends in one of two ways. It **applies now**: the contribution records
the new amount straight away. Or it becomes the **Next Amount**: the
contribution keeps its amount and records the new one beside it, to be applied
when the renewal that carries it is paid.

What decides between the two is whether the rest of the current period has to
be paid for at the new amount. A monthly contribution has nothing left to pay
for. An annual one has the difference for the whole months that remain, and
the member chooses whether to pay it now.

[Contributions and payments](../README.md) explains what a recurring
contribution is. Where GoCardless differs is in
[GoCardless](../gocardless.md#changing-the-amount-or-the-period).

A statement marked "from the code" or "from production logs" was not seen in a
run, see [Flows](../README.md#flows).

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
sent.

**Refused.** A change needs a saved card, and cancelling removes the card: a
contact who cancelled saves one again first. A member cannot go from annual to
monthly, because the year is paid in advance and beabee has no rule for the
months that remain.

**A new subscription** is created when no subscription pays for a membership:
there is none, its first payment was never authenticated, or the membership
has run out. It is a start on the saved card, see
[Starting a recurring contribution](./start-contribution.md): a member is first charged
on the Renewal Date, anyone else at once. A subscription that is replaced is
cancelled without an email, and the contribution is not marked as cancelled.

**Nothing to pay.** Every change of a monthly contribution, also a decrease, a
change to annual and the fee option, and an annual increase whose difference
is under 1.00. Stripe issues an invoice for 0, which is stored as a payment
of 0. For a change to annual, the year starts on the Renewal Date.

**The difference** is for the whole months left in the year. On the first day
of an annual contribution of 60, an increase to 120 costs 55: eleven months.

**Difference not paid.** Stripe holds the change until the payment is
authenticated. It then applies the change, and beabee moves the Next Amount to
the amount (from the code). If it never is, or the card was declined, Stripe
drops the change after about a day and voids the invoice, and the payment
becomes cancelled. Stripe reports that with
`customer.subscription.pending_update_expired`, and beabee clears a
`nextAmount` that is marked as pending (from the code).

**By direct debit** the price changes at once, and the invoice for the
difference is collected by debit (from the code).

**A decrease is never refunded.** It is scheduled also when the member chose
to pay now.

**A second change** replaces a Next Amount, and releases the schedule that
carried it.
