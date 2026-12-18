# Changing the payment method with a confirmation token

A contact who is logged in and whose recurring contribution Stripe collects
replaces their saved card with another card, in one request. The browser hands
the new card to Stripe, which answers with a confirmation token, and beabee
saves the card with that token. This page follows that one path through every
part of beabee it touches. No amount or period is sent.

Both frontends change the payment method this way. The API also takes the
change in two requests, which sets the new card up with a SetupIntent, see
[Changing the payment method](../update-payment-method.md).
[Contributions and payments](../../README.md) explains what a recurring
contribution is.

A statement marked "from the code" or "from production logs" was not seen in a
run, see [Flows](../../README.md#flows). The runs created the token through
Stripe's test helper, in place of a browser.

## Sequence

The arrows into the database name the table and the fields a step writes. The
numbered lines are the steps the rest of the page refers to. Step 2 branches
on whether the contact may change the payment method, and then on what Stripe
makes of the new card. The events of step 3 are the ones beabee handles, in
the order Stripe created them.

```mermaid
sequenceDiagram
    participant B as Browser
    box beabee
        participant A as API app
        participant D as Database
        participant W as Webhook app
    end
    participant S as Stripe

    Note over B,S: 1. The card goes to Stripe, nothing is saved or charged
    B->>S: create confirmation token with the card
    S-->>B: token
    Note over B,S: 2. The contact asks to change the payment method
    B->>A: PUT /contact/me/payment-method<br/>(payment: method and token)
    alt Stripe does not collect the contribution,<br/>or its first payment waits for authentication
        A-->>B: 400 cant-update-contribution
    else
        A->>S: read token
        A->>D: payment_flow: ID from the token, taken
        A->>S: save the card with the token
        alt saved
            A->>S: make the card the subscription's own
            A->>D: contact_payment_account: mandateId
            A->>S: detach the previous card
            A->>S: copy the card's billing address to the customer
            A-->>B: 200, the contribution with the new card
        else needs authentication
            A->>D: payment_flow: let go
            A-->>B: 400 payment-requires-action
        else declined
            A-->>B: 400 payment-failed
        end
    end
    Note over B,S: 3. Stripe reports the new card
    alt saved
        S->>W: setup_intent.succeeded
        Note over W: the request has carried the flow out,<br/>nothing written
        S->>W: setup_intent.succeeded
        Note over W: Stripe's own for the subscription,<br/>not one of beabee's, nothing written
        S->>W: customer.subscription.updated
        Note over W: nothing written
        S->>W: payment_method.detached
        Note over W: no account has this card any more,<br/>nothing written
    else needs authentication
        Note over W,S: no event beabee handles<br/>until the contact authenticates
    else declined
        Note over W,S: no event beabee handles
    end
    Note over B,S: 4. The next renewal
    Note over S: charged to the new card
```

The contribution, the subscription's amount and the membership are not
touched. No email is sent and nothing is added to `activity_event`.

**The card becomes the subscription's own.** The subscription names the card
it charges, so the customer needs no default card. A customer whose previous
card was its default has no default afterwards. Stripe sets the card up for
the subscription with a SetupIntent of its own, which is the second
`setup_intent.succeeded` of step 3.

**Needs authentication.** Step 2 answers with a `clientSecret`, with which the
browser authenticates the card. Until then nothing has changed: the contact
keeps the previous card and the subscription charges it. Once Stripe reports
the card as saved, the webhook app does what step 2 does for a saved card
(from the code). A contact who never authenticates keeps the previous card.

**Declined.** Nothing changes. The new card is not attached to the customer.

**Only a contribution that Stripe collects** has a payment method to replace.
A contact without a contribution and a manual contributor get 400
`cant-update-contribution`. So does a contact whose first payment still waits
for authentication, see
[Starting a recurring contribution with a confirmation token](./start-contribution.md).

**A contributor who cancelled** can save a card this way. They have no
subscription and no saved card, so only the account gets the new card and the
customer the address. The contribution stays cancelled, and nothing is
collected until they start again.

**A direct debit** is replaced with another bank account in the same way, and
the request then names direct debit as its method. Stripe sends no second
`setup_intent.succeeded` for it.

**Another kind of payment method**, for example direct debit in place of a
card, is a switch, see
[Switching to another kind of payment method](../switch-payment-method.md). It
answers 400 `cant-update-contribution` while a subscription pays for a
membership.

**A token changes the payment method once.** `payment_flow` gets its ID from
the token before the card is saved, so a second request with the same token
answers 400 `payment-failed` with the reason `confirmation_token_used`. The
row stays after the change, also after a declined card, and `database clean`
removes it after seven days (from the code).

**A token that does not fit the request** is refused before anything is
stored, as for a start. One for another kind of payment method than the
request names answers 400 `bad-request`.

**The billing address** of the new card replaces the customer's address. A
card without one clears it.
