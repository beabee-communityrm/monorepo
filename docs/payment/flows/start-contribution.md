# Starting a contribution

A contact who is logged in and has no contribution starts one and pays by card
through Stripe. This page follows that one path through every part of beabee
it touches. The start is two requests: one before the card is saved at Stripe,
and one after it, which creates the customer and the subscription.

[Contributions and payments](../README.md) explains what a contribution is. A
visitor without an account takes the same steps spread over a signup, see
[Joining with a contribution](./join.md). How a provider sets up the payment
method and takes the first payment is in its document:
[Stripe](../stripe.md#starting-a-contribution),
[GoCardless](../gocardless.md#starting-a-contribution).

Observed in runs against Stripe in test mode: the first payment succeeds, is
declined, and needs authentication; a declined start is followed by a second
one; and a contact cancels and starts again while still a member. A statement
marked "from the code" was not seen in a run, see
[Flows](../README.md#flows).

## Sequence

For a contact who is not a member and has no account at Stripe. The arrows
into the database name the table and the fields a step writes. The numbers are
the requests and events the rest of the page refers to. The events of step 4
are the ones beabee handles, in the order Stripe created them. `activity_event`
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

    B->>A: 1. POST /contact/me/contribution (amount, period, payment method)
    A->>S: create SetupIntent
    A->>D: payment_flow
    A-->>B: client secret
    B->>S: 2. confirm SetupIntent with the card
    Note over S: card saved, nothing charged, no customer yet
    B->>A: 3. POST /contact/me/contribution/complete (SetupIntent ID)
    A->>D: lock payment_flow
    A->>S: read SetupIntent and card
    A->>D: contact_payment_account: provider, method
    A->>S: create customer, attach card, make it the default
    A->>D: contact_payment_account: customerId, mandateId
    A->>S: create subscription, charged at once
    alt paid, or needs authentication
        A->>D: contact_contribution: provider, period,<br/>monthlyAmount, payFee, subscriptionId
        A->>D: contact_role: member until<br/>period end plus grace period
        A-->>B: paid: 200, the contribution<br/>needs authentication: 400 payment-requires-action
    else declined
        A->>S: cancel subscription
        A-->>B: 400 payment-failed
    end
    alt paid
        S->>W: 4. invoice.created
        W->>D: payment: successful
        S->>W: invoice.paid
        W->>D: contact_role: the same date again
    else needs authentication
        S->>W: 4. invoice.payment_failed
        W->>D: activity_event: contact.payment.failed
        S->>W: invoice.created
        W->>D: payment: pending
    else declined
        S->>W: 4. invoice.payment_failed
        W->>D: activity_event: contact.payment.failed
        S->>W: invoice.created
        W->>D: payment: pending
        S->>W: invoice.updated
        W->>D: payment: cancelled
        S->>W: invoice.voided
        W->>D: activity_event: contact.payment.cancelled
        S->>W: customer.subscription.updated
        Note over W: no contact has this subscription,<br/>nothing written
    end
```

**Paid.** The request of step 3 grants the membership. The payment row is
written only by the webhook: in a run where no event reached the webhook app,
the start ended with a member and no payment row. No email is sent.

**Needs authentication.** Step 3 answers 400 with a `clientSecret`, and the
browser authenticates the payment with it. The contribution is stored and the
contact is a member while the payment is pending. What follows a completed or
an abandoned authentication is in
[Stripe](../stripe.md#starting-a-contribution); neither was run.

**Declined.** The writes above the first branch have happened, so the contact
has a customer and a saved card, no contribution and no membership. This is
the "saved payment method only" state from
[Contact states](../README.md#contact-states). The subscription was never
stored, which is why the event for its expiry finds no contact.

**A second submit of step 3** finds `payment_flow` locked, changes nothing and
answers 200 with the contribution as it stands. That is also the answer after
a declined or an unauthenticated first submit.

## Other starting points

What step 3 does depends on what the contact has when they start:

```mermaid
flowchart TD
    start(["Member returns with a payment method set up"])
    same{"Saved payment method<br/>of the same kind?"}
    endOld["What the contact had is released,<br/>see Switching"]
    save["Account: created at this provider if there is none,<br/>new payment method saved in place of the previous one"]
    member{"Is the contact<br/>a member?"}
    now["Subscription created,<br/>charges as soon as the provider can"]
    later["Subscription created,<br/>first charges on the Renewal Date"]
    record["Contribution: records the provider, period,<br/>amount, subscription and whether the fee is paid"]
    grant["Membership: granted or extended"]

    start --> same
    same -- "no: different kind, or none" --> endOld --> save
    same -- "yes" --> save
    save --> member
    member -- "no" --> now --> record
    member -- "yes" --> later --> record
    record --> grant
```

**A saved card**, for example after a declined start. Step 3 creates no
customer. It attaches the new card to the existing one, makes it the default
and detaches the previous card, and `contact_payment_account` gets the new
`mandateId`. The rest is as in the diagram.

**A member**, for example a contact who cancelled and starts again before the
membership runs out. The subscription is created without a charge and its
first invoice is due on the Renewal Date, so that time already paid for is not
paid twice. Step 3 writes `subscriptionId` and
clears `cancelledAt` on `contact_contribution`; `contact_role` keeps its date.
Stripe sends no event that beabee handles, so there is no payment row until
the Renewal Date.

**A saved payment method of another kind** is released first, see
[Switching](../README.md#switching). A manual contributor is such a contact,
and also gets the "manual to automatic" email (from the code). This was not
run for this page.

## If a step does not finish

| Stops after                     | What is left                                  | What clears it                                                                                     |
| ------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Step 1 or 2: the contact leaves | `payment_flow`, an unused SetupIntent         | `database clean` removes the row after seven days (from the code). The SetupIntent stays at Stripe |
| Step 3, payment declined        | A customer with a saved card, no contribution | A new start, which replaces the card                                                               |
| Step 3, before step 4           | A member without a payment row                | The webhook. Stripe repeats an event the webhook app did not accept                                |
