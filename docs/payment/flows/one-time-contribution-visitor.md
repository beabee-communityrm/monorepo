# A one-time contribution without an account

A visitor without an account signs up with a one-time contribution and pays
by card through Stripe. This page follows that one path through every
part of beabee it touches. The contact, the Stripe customer and the charge all
come from the request that follows the card being saved, before the email
address is confirmed. That is the opposite order to
[joining with a recurring contribution](./join.md), where nothing exists until
the email address is confirmed.

The payment on this page is set up with a SetupIntent. Both frontends take it
with a confirmation token instead, see [Joining with a confirmation
token](./v2/join.md#a-one-time-contribution).

[Contributions and payments](../README.md) explains what a one-time
contribution is. The rules every one follows are in
[A one-time contribution by a contact](./one-time-contribution.md).

A statement marked "from the code" or "from production logs" was not seen in a
run, see [Flows](../README.md#flows).

## Sequence

The arrows into the database name the table and the fields a step writes. The
numbered lines are the steps the rest of the page refers to. The events
of step 4 are the ones beabee handles, in the order Stripe created them; an
`invoice.updated` that changes nothing is left out. `activity_event` appears
only where an entry is all an event causes.

```mermaid
sequenceDiagram
    participant B as Browser
    box beabee
        participant A as API app
        participant D as Database
        participant W as Webhook app
    end
    participant S as Stripe

    Note over B,S: 1. The visitor signs up
    B->>A: POST /signup (email, amount, payment method)
    A->>S: create SetupIntent
    A->>D: payment_flow, signup_flow
    A-->>B: client secret
    Note over B,S: 2. The card is saved at Stripe, nothing is charged
    B->>S: confirm SetupIntent with the card
    Note over B,S: 3. The one-time contribution is charged
    B->>A: POST /signup/complete (SetupIntent ID, name)
    A->>D: payment_flow: name
    A->>D: lock signup_flow and payment_flow
    A->>S: read SetupIntent and card
    A->>D: contact, empty contact_contribution
    A->>D: contact_payment_account: provider
    A->>S: create customer, attach card
    A->>D: contact_payment_account: customerId
    A->>S: create invoice for the amount, pay it with the card
    alt paid
        A->>D: signup_flow: contactId, loginOnConfirm
        A-->>B: 204, account setup email sent
    else declined, or needs authentication
        A-->>B: 400 payment-failed, no email
    end
    Note over B,S: 4. Stripe reports the payment
    S->>W: invoice.created
    W->>D: payment: draft, type one-time
    alt paid
        S->>W: invoice.updated
        W->>S: detach card from customer
        W->>D: payment: successful
        S->>W: invoice.paid
        W->>D: activity_event: contact.payment.successful
        Note over W: one-time contribution email sent
    else declined, or needs authentication
        S->>W: invoice.updated
        W->>D: payment: pending
        S->>W: invoice.payment_failed
        W->>D: activity_event: contact.payment.failed
        W->>S: mark invoice uncollectible
        S->>W: invoice.updated
        W->>S: detach card from customer
        W->>D: payment: failed
        S->>W: invoice.marked_uncollectible
        W->>D: activity_event: contact.payment.failed
    end
    Note over B,S: 5. The visitor confirms the email address
    opt paid, and the visitor opens the link in the email
        B->>A: POST /signup/confirm-email (link from the email)
        A->>D: signup_flow: confirmedAt
        A-->>B: 200, logged in
    end
```

**Paid.** A one-time contribution is a payment and nothing else: the contact
is not a member and has no recurring contribution.

**Declined, or needs authentication.** There is no authentication step for a
one-time contribution, so both end the same way. The contact exists with a
Stripe customer and a failed payment, and gets no email, so there is no link
to open.

**A second attempt with the same email address** uses the contact and the
customer the failed attempt left, and adds a second payment. The same holds
for any contact who already has the email address: the payment is added to
them, and the name and password entered on the form are not applied (from the
code).

**The emails depend on the instance.** The account setup email, the one-time
contribution email and the email for a failed one are each sent only if the
instance has that template (from the code).

**A flow that is not finished** leaves `signup_flow`, `payment_flow` and an
unused SetupIntent. `database clean` removes the rows after one and seven days
(from the code). The SetupIntent stays at Stripe.
