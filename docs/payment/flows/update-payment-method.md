# Changing the payment method

A contact who is logged in replaces their saved card with another card, both
through Stripe. This page follows that change through every part of beabee it
touches. It has the two requests of a start: one before the new card is saved
at Stripe, and one after it. No amount or period is sent.

The payment on this page is set up with a SetupIntent. Both frontends change
the payment method with a confirmation token instead, see [Changing the
payment method with a confirmation token](./v2/update-payment-method.md).

[Contributions and payments](../README.md) explains what a recurring
contribution is. Where GoCardless differs is in
[GoCardless](../gocardless.md#changing-the-payment-method).

A statement marked "from the code" or "from production logs" was not seen in a
run, see [Flows](../README.md#flows).

## Sequence

The arrows into the database name the table and the fields a step writes. The
numbered lines are the steps the rest of the page refers to. The event of
step 4 is the one beabee handles.

```mermaid
sequenceDiagram
    participant B as Browser
    box beabee
        participant A as API app
        participant D as Database
        participant W as Webhook app
    end
    participant S as Stripe

    Note over B,S: 1. The contact asks to change the payment method
    B->>A: PUT /contact/me/payment-method (payment method)
    alt no payment method sent, and none saved
        A-->>B: 400 no-payment-method
    else another kind than the saved one,<br/>while a subscription pays for a membership
        A-->>B: 400 cant-update-contribution
    else
        A->>S: create SetupIntent
        A->>D: payment_flow
        A-->>B: client secret
    end
    Note over B,S: 2. The card is saved at Stripe, nothing is charged
    B->>S: confirm SetupIntent with the card
    Note over B,S: 3. The change is completed
    B->>A: POST /contact/me/payment-method/complete (SetupIntent ID)
    A->>D: lock payment_flow
    A->>S: read SetupIntent and card
    alt no customer at Stripe
        A->>D: contact_payment_account: provider, method
        A->>S: create customer, attach card, make it the default
        A->>D: contact_payment_account: customerId, mandateId
    else a customer at Stripe
        A->>S: attach card, make it the default,<br/>detach the previous card if there is one
        A->>D: contact_payment_account: mandateId
    end
    A-->>B: 200, the contribution with the new card
    Note over B,S: 4. Stripe reports the detached card
    S->>W: payment_method.detached
    Note over W: no account has this card any more,<br/>nothing written
    Note over B,S: 5. The next renewal
    Note over S: charged to the new card
```

The contribution, the subscription and the membership are not touched. No
email is sent and nothing is added to `activity_event`.

**The subscription follows the customer.** It charges the customer's default
card, so the change needs no request for the subscription itself. The
customer's address is replaced with the billing address of the new card.

**A contact without a subscription** can save a card this way: one who never
started, one whose start was declined, or one who cancelled. Nothing is
collected until they start or change the amount or the period, and a
cancelled contribution stays cancelled.

**The kind of payment method can be left out** of step 1. The saved kind is
then used.

**A second submit of step 3** changes nothing and answers 200.

**Another kind of payment method**, for example direct debit in place of a
card, is a switch, see
[Switching to another kind of payment method](./switch-payment-method.md). It
is refused at step 1 while a subscription pays for a membership.

**A change that is not finished** leaves `payment_flow` and an unused
SetupIntent. `database clean` removes the row after seven days (from the
code). The SetupIntent stays at Stripe.
