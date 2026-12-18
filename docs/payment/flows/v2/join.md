# Joining with a confirmation token

A visitor without an account fills in the join form and pays by card through
Stripe. The browser hands the card to Stripe, which answers with a
confirmation token, and beabee takes the payment with that token. This page
follows the two things a visitor can join with through every part of beabee
they touch: a recurring contribution and a one-time contribution.

**The two are charged at different moments**, which is a product decision:

- A recurring contribution is charged when the visitor confirms their email
  address. Until then beabee only stores the token, and nothing about the
  contact exists.
- A one-time contribution is charged by the request that submits the join
  form, before the email address is confirmed.

Both frontends join this way. The API also takes a join that sets the payment
up with a SetupIntent, see
[Joining with a recurring contribution](../join.md) and
[A one-time contribution without an account](../one-time-contribution-visitor.md).
A visitor who pays through GoCardless is sent to its pages first, see
[Joining by GoCardless](./join-gocardless.md).
[Contributions and payments](../../README.md) explains what a recurring and a
one-time contribution are.

A statement marked "from the code" or "from production logs" was not seen in a
run, see [Flows](../../README.md#flows). The runs created the token through
Stripe's test helper, in place of a browser.

## A recurring contribution

The arrows into the database name the table and the fields a step writes. The
numbered lines are the steps the rest of the page refers to. The events of
step 4 are the ones beabee handles, in the order Stripe created them.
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

    Note over B,S: 1. The card goes to Stripe, nothing is saved or charged
    B->>S: create confirmation token with the card
    S-->>B: token
    Note over B,S: 2. The visitor submits the join form
    B->>A: POST /signup (email, name, amount, period,<br/>payment: method and token)
    A->>S: read token
    A->>D: payment_flow: ID from the token, with the token
    A->>D: signup_flow
    A-->>B: 204, confirmation email sent
    Note over B,S: 3. The visitor confirms the email address
    B->>A: POST /signup/confirm-email (link from the email)
    A->>D: lock signup_flow, payment_flow: taken
    A->>S: read token
    A->>D: contact, empty contact_contribution
    A->>S: create customer
    A->>D: contact_payment_account: provider, customerId
    A->>S: create subscription with the token,<br/>charged at once
    alt paid, or needs authentication
        A->>D: contact_payment_account: mandateId, method
        A->>S: copy the card's billing address to the customer
        A->>D: contact_contribution: provider, period, monthlyAmount,<br/>payFee, subscriptionId
        A->>D: contact_role: member until<br/>period end plus grace period
        A->>D: signup_flow: contactId, confirmedAt
        A-->>B: 200, logged in, welcome email sent<br/>needs authentication: with paymentClientSecret
    else declined
        A->>S: remove subscription
        A->>D: signup_flow: contactId, confirmedAt
        A-->>B: 200 with paymentError failed, logged in,<br/>"contribution didn't start" email sent
    end
    Note over B,S: 4. Stripe reports the first payment
    alt paid
        S->>W: invoice.created
        W->>D: payment: pending
        S->>W: invoice.updated
        W->>D: payment: successful
        S->>W: invoice.paid
        W->>D: contact_role: the same date again
        S->>W: customer.subscription.updated
        Note over W: nothing written
    else needs authentication
        S->>W: invoice.created
        W->>D: payment: pending
        S->>W: invoice.payment_failed
        Note over W: the payment waits for the contact,<br/>nothing written
        S->>W: invoice.updated
        Note over W: nothing changes
    else declined
        S->>W: invoice.created
        W->>D: payment: pending
        S->>W: invoice.payment_failed
        W->>D: activity_event: contact.payment.failed
        S->>W: invoice.updated
        W->>D: payment: cancelled
        S->>W: invoice.voided
        W->>D: activity_event: contact.payment.cancelled
        S->>W: customer.subscription.updated
        Note over W: no contact has this subscription,<br/>nothing written
    end
```

**Nothing exists until the email address is confirmed.** Step 2 stores the
token in `payment_flow` and starts nothing at Stripe. The contact, the
customer and the subscription all come from step 3.

**The membership starts before the first payment is approved.** A card that
needs authentication answers step 3 with a `paymentClientSecret`, with which
the browser authenticates the payment. The contact is already logged in and a
member by then, and has the welcome email, so a new member can use what
members have at once and does not wait for the payment. The subscription is
incomplete and Stripe charges nothing until the payment is authenticated. What
follows, also when it never is, is the same as for a start, see
[Starting a recurring contribution with a confirmation token](./start-contribution.md).

**Declined.** The signup still finishes. Step 3 answers 200 with
`paymentError: failed`, and the visitor is logged in as a contact without a
membership or a contribution. The account keeps the customer the request
created and has no card. The "contribution didn't start" email takes the place
of the welcome email. The contact can start a contribution from their profile.

**A token that was stored for too long** is not used. Stripe lets a token
expire twelve hours after it was created, so a confirmation more than eleven
hours after step 2 answers 200 with `paymentError: expired` and starts nothing
at Stripe. The contact is left as after a declined payment, without a customer
(from the code).

**A second request with the link** answers 200 without `paymentClientSecret`
or `paymentError`: both are only in the answer of the first. It logs in again
for five minutes after the first, and not later.

**A direct debit** joins in the same way, and the request then names direct
debit as its method. Step 3 answers 200 while the payment is pending, the
bank account is attached to the customer at once and the subscription is
active. How long a direct debit takes is in
[Renewals and failed payments](../renewal.md).

**A join that is not finished** leaves `signup_flow` and `payment_flow`, and
nothing at Stripe. `database clean` removes the rows after one and seven days
(from the code).

## A one-time contribution

The events of step 3 are the ones beabee handles, in the order Stripe created
them; an `invoice.updated` that changes nothing is left out.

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
    Note over B,S: 2. The visitor submits the join form,<br/>the one-time contribution is charged
    B->>A: POST /signup (email, name, amount,<br/>payment: method and token)
    A->>S: read token
    A->>D: payment_flow: ID from the token, with the token
    A->>D: signup_flow
    A->>D: lock signup_flow, payment_flow: taken
    A->>D: contact, empty contact_contribution
    A->>S: create customer
    A->>D: contact_payment_account: provider, customerId
    A->>S: create invoice for the amount,<br/>pay it with the token
    alt paid
        A->>D: signup_flow: contactId
        A-->>B: 204, account setup email sent
    else needs authentication
        A->>D: payment_flow: paymentFlowId, the invoice
        A->>D: signup_flow: contactId
        A-->>B: 400 payment-requires-action,<br/>account setup email sent
    else declined
        A-->>B: 400 payment-failed, no email
    end
    Note over B,S: 3. Stripe reports the payment
    S->>W: invoice.created
    W->>D: payment: draft, type one-time
    S->>W: invoice.updated
    W->>D: payment: amount
    S->>W: invoice.updated
    W->>D: payment: pending
    alt paid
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
    end
    Note over B,S: 4. The visitor confirms the email address
    opt the visitor opens the link in the email
        B->>A: POST /signup/confirm-email (link from the email)
        A->>D: signup_flow: confirmedAt
        A-->>B: 200, logged in
    end
```

**Paid.** A one-time contribution is a payment and nothing else: the contact
is not a member and has no recurring contribution. The account has a customer
and no card, as the token saves none.

**Needs authentication.** Step 2 answers with a `clientSecret`, with which the
browser authenticates the payment. The contact exists and has the account
setup email by then, and the link in it logs in while the payment is still
pending. What becomes of a payment that is never authenticated is in
[A one-time contribution with a confirmation token](./one-time-contribution.md).

**Declined.** Step 2 answers with Stripe's reason for the decline. The contact
exists with a customer and a failed payment, and gets no email, so there is
no link to open.

**A second attempt with the same email address** uses the contact and the
customer the failed attempt left, and adds a second payment. The name entered
on the form is not applied. The same holds for any contact who already has
the email address (from the code).

**The emails depend on the instance.** The account setup email and the
one-time contribution email are each sent only if the instance has that
template (from the code).

## Both

**A token joins once.** `payment_flow` gets its ID from the token, so a second
join with the same token answers 400 `payment-failed` with the reason
`confirmation_token_used` and stores nothing.

**A token that does not fit the request** answers 400 `bad-request` before
anything is stored: one for another kind of payment method than the request
names, and one that does not save its payment method for a recurring
contribution. The others are listed in
[Starting a recurring contribution with a confirmation token](./start-contribution.md).

**The signup endpoints share one allowance** of five requests a minute from
one address. A sixth request to any of them is answered 429.
