# A one-time contribution with a confirmation token

A contact who is logged in makes a one-time contribution and pays by card or
SEPA direct debit through Stripe, in one request. The browser hands the
payment method to Stripe, which answers with a confirmation token, and beabee
takes the payment with that token. This page follows that one path through
every part of beabee it touches.

Both frontends take a one-time contribution this way. The API also takes one
in two requests, which sets the payment up with a SetupIntent, see
[A one-time contribution by a contact](../one-time-contribution.md).
[Contributions and payments](../../README.md) explains what a one-time
contribution is. GoCardless takes no one-time contributions.

A statement marked "from the code" or "from production logs" was not seen in a
run, see [Flows](../../README.md#flows). The runs created the token through
Stripe's test helper, in place of a browser.

## Sequence

The arrows into the database name the table and the fields a step writes. The
numbered lines are the steps the rest of the page refers to. Step 2 branches
on whether the contact has an account at Stripe, and on what Stripe makes of
the payment. The events of step 3 are the ones beabee handles, in the order
Stripe created them; an `invoice.updated` that changes nothing is left out.
`activity_event` appears only where an entry is all an event causes.

```mermaid
sequenceDiagram
    participant B as Browser
    box beabee
        participant A as API app
        participant D as Database
        participant W as Webhook app
    end
    participant S as Stripe

    Note over B,S: 1. The payment method goes to Stripe,<br/>nothing is saved or charged
    B->>S: create confirmation token<br/>with the card or bank account
    S-->>B: token
    Note over B,S: 2. The contact asks to pay once
    B->>A: POST /contact/me/payment<br/>(amount, payFee, payment: method and token)
    A->>S: read token
    A->>D: payment_flow: ID from the token, taken
    opt no account at Stripe
        A->>S: create customer
        A->>D: contact_payment_account: provider, customerId
    end
    A->>S: create invoice for the amount,<br/>pay it with the token
    alt paid
        A-->>B: 204
    else a direct debit that is being collected
        A->>S: mark the invoice as accepted
        A-->>B: 204
    else needs authentication
        A->>D: payment_flow: paymentFlowId, the invoice
        A-->>B: 400 payment-requires-action
    else declined
        A-->>B: 400 payment-failed
    end
    Note over B,S: 3. Stripe reports the payment
    S->>W: invoice.created
    W->>D: payment: draft, type one-time
    S->>W: invoice.updated
    W->>D: payment: amount
    S->>W: invoice.updated
    W->>D: payment: pending
    alt paid, by card at once<br/>or by direct debit later
        S->>W: invoice.updated
        W->>D: payment: successful
        S->>W: invoice.paid
        W->>D: activity_event: contact.payment.successful
        Note over W: one-time contribution email sent
    else needs authentication
        S->>W: invoice.payment_failed
        Note over W: the payment waits for the contact,<br/>nothing written
    else declined
        S->>W: invoice.payment_failed
        W->>D: activity_event: contact.payment.failed
        W->>S: mark invoice uncollectible
        S->>W: invoice.updated
        W->>D: payment: failed
        S->>W: invoice.marked_uncollectible
        W->>D: activity_event: contact.payment.failed
    else a direct debit that fails
        S->>W: invoice.payment_failed
        W->>D: activity_event: contact.payment.failed
        W->>S: mark invoice uncollectible
        Note over W: failed one-time contribution email sent
        S->>W: invoice.updated
        W->>D: payment: failed
        S->>W: invoice.marked_uncollectible
        W->>D: activity_event: contact.payment.failed
    end
```

**Nothing else is touched.** A contact with a recurring contribution keeps it,
their saved payment method and their membership as they are. A one-time
contribution makes no one a member.

**Any contact can make one**, with or without a recurring contribution. The
kind of payment method can differ from the saved one. A contact whose
contribution is manual or collected by GoCardless gets an account at Stripe
next to the one they have (from the code).

**The payment method is never saved.** It is not attached to the customer at
any step, so there is nothing to remove after the payment. A token that saves
its payment method answers 400 `bad-request` before anything is stored. The
customer's address stays as it is.

**Needs authentication.** Step 2 answers with a `clientSecret`, with which the
browser authenticates the payment. Stripe then reports the invoice as paid
(from the code). The payment stays pending until then, and `payment_flow`
names its invoice so that the payment can be given up: `database clean` voids
the invoice of a payment that has waited for a day, sends the email for a
failed one-time contribution and removes the row. Stripe reports the voided
invoice, the payment becomes cancelled, and `contact.payment.cancelled` is
added to `activity_event`. The run set the row's date back by hand, as the
day cannot be waited for.

**Declined.** The invoice is marked uncollectible so that Stripe does not try
again. No email is sent, as the contact sees the failure in the browser.

**A direct debit is not paid within the request.** Step 2 answers 204 while
the payment is pending, and the invoice gets a mark that says so. A direct
debit that fails afterwards is the one failure the contact is not there to
see, so the mark is what sends them the email. How long a direct debit takes
is in [Renewals and failed payments](../renewal.md).

**The fee option raises the charge.** With it, 20.00 by card was charged as
20.50.

**A token pays once.** `payment_flow` gets its ID from the token before
anything is charged, so a second request with the same token answers 400
`payment-failed` with the reason `confirmation_token_used` and charges
nothing. The row stays after the payment, and `database clean` removes it
after seven days (from the code).

**A token that does not fit the request** is refused before anything is
stored, as for a start, see
[Starting a recurring contribution with a confirmation token](./start-contribution.md).

**The emails depend on the instance.** The one-time contribution email and the
email for a failed one are each sent only if the instance has that template
(from the code).

**The invoice carries a mark** that says it is a one-time contribution paid
with a token, which is how the webhook app tells it from an invoice of a
subscription and from one that charges a saved payment method (from the
code).
