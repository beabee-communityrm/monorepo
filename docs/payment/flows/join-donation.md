# Joining with a one-time donation

A visitor without an account fills in the join form with a one-time donation
and pays by card through Stripe. This page follows that one path through every
part of beabee it touches. The contact, the Stripe customer and the charge all
come from the request that follows the card being saved, before the email
address is confirmed. That is the opposite order to
[joining with a contribution](./join.md), where nothing exists until the email
address is confirmed.

What a one-time donation is, and the rules every donation follows, are in
[Contributions and payments](../README.md#one-time-donations).

Observed in runs against Stripe in test mode: the payment succeeds, is
declined, and needs authentication, and a declined donation is followed by a
second attempt with the same email address. A statement marked "from the code"
was not seen in a run, see [Flows](../README.md#flows).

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

    Note over B,S: 1. The visitor submits the join form
    B->>A: POST /signup (email, amount, payment method)
    A->>S: create SetupIntent
    A->>D: payment_flow, signup_flow
    A-->>B: client secret
    Note over B,S: 2. The card is saved at Stripe, nothing is charged
    B->>S: confirm SetupIntent with the card
    Note over B,S: 3. The donation is charged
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
    alt paid
        S->>W: invoice.created
        W->>D: payment: pending
        S->>W: invoice.updated
        W->>S: detach card from customer
        W->>D: payment: successful
        S->>W: invoice.paid
        W->>D: activity_event: contact.payment.successful
        Note over W: donation email sent
    else declined, or needs authentication
        S->>W: invoice.created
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
    Note over B,S: 5. The donor confirms the email address
    opt paid, and the donor opens the link in the email
        B->>A: POST /signup/confirm-email (link from the email)
        A->>D: signup_flow: confirmedAt
        A-->>B: 200, logged in
    end
```

**Paid.** The contact is not a member and has no contribution: the donation is
a payment row and nothing else. The payment row is written only by the
webhook: in a run where no event reached the webhook app, the join ended with
a paid invoice at Stripe, no payment row, no donation email and the card still
attached to the customer.

**Declined, or needs authentication.** beabee treats both the same; there is no
authentication step for a donation. The writes above the first branch have
happened, so the contact exists with a Stripe customer, and the webhook adds a
failed payment. The visitor gets no email, so there is no link to open, and
`signup_flow` stays locked and is never linked to the contact.

**A second attempt with the same email address** starts a new `signup_flow`
and runs the same steps. Step 3 creates neither a contact nor a customer: it
uses the ones the failed attempt left. A paid donation is then a second
payment row beside the failed one, and the rest is as in the paid branch. The
same holds for any contact who already has the email address: the donation is
added to them, and the name and password entered with the signup are not
applied (from the code).

**The card is not kept.** The webhook app detaches it once the invoice is
paid or uncollectible. The contact's account at Stripe has a customer and no
payment method.

**The emails depend on the instance.** The account setup email, the donation
email and the failed-donation email are each sent only if the instance has
that template (from the code). The webhook app sends the failed-donation email
when it marks the invoice uncollectible; the test data has no template for it,
so the runs show the attempt and not the email.

## If a step does not finish

| Stops after                       | What is left                                                                      | What clears it                                                                                              |
| --------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Step 1 or 2: the visitor leaves   | `signup_flow`, `payment_flow`, an unused SetupIntent                              | `database clean` removes the rows after one and seven days (from the code). The SetupIntent stays at Stripe |
| Step 3, payment failed            | A contact with a Stripe customer and a failed payment, and a locked `signup_flow` | A second attempt with the same email address uses the contact. The first `signup_flow` stays locked         |
| Step 3 paid, before step 4        | A paid invoice without a payment row, the card still attached, no donation email  | The webhook. Stripe repeats an event the webhook app did not accept                                         |
| Step 3 failed, before step 4      | An open invoice, the card still attached, no payment row                          | The webhook                                                                                                 |
| Step 5: the email is never opened | Nothing is missing: the donation is complete                                      | Nothing to clear                                                                                            |
