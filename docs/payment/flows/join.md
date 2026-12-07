# Joining with a contribution

A visitor without an account fills in the join form, pays by card through
Stripe, and confirms their email address. This page follows that one path
through every part of beabee it touches. Nothing about the contact exists
until the email address is confirmed: the contact, the Stripe customer and the
subscription are all created by that one request.

What a contribution is, and the rules every start follows, are in
[Contributions and payments](../README.md).

## How this page was checked

Each statement here is one of:

- **Observed.** A join was run against Stripe in test mode, and the rows of
  every table below were read after each step. Three runs: the first payment
  succeeds, is declined, and needs authentication.
- **From the code.** Read from the code, not seen in a run. These are marked.

## Sequence

The arrows into the database name the table and the fields a step writes. The
numbers are the requests and events the rest of the page refers to.

```mermaid
sequenceDiagram
    participant B as Browser
    box beabee
        participant A as API app
        participant D as Database
        participant W as Webhook app
    end
    participant S as Stripe

    B->>A: 1. POST /signup (email, amount, period, payment method)
    A->>S: create SetupIntent
    A->>D: payment_flow, signup_flow
    A-->>B: client secret
    B->>S: 2. confirm SetupIntent with the card
    Note over S: card saved, nothing charged, no customer yet
    B->>A: 3. POST /signup/complete (SetupIntent ID, name)
    A->>D: payment_flow: name
    A-->>B: 204, confirmation email sent
    B->>A: 4. POST /signup/confirm-email (link from the email)
    A->>D: lock signup_flow and payment_flow
    A->>S: read SetupIntent and card
    A->>D: contact, empty contact_contribution
    A->>D: contact_payment_account: method
    A->>S: create customer, attach card, make it the default
    A->>D: contact_payment_account: customerId, mandateId
    A->>S: create subscription, charged at once
    alt paid, or needs authentication
        A->>D: contact_contribution: provider, period, monthlyAmount, payFee, subscriptionId
        A->>D: contact_role: member until period end plus grace period
        A->>D: signup_flow: contactId, confirmedAt
        A-->>B: 200, logged in, welcome email sent
        S->>W: 5. invoice.created
        W->>D: payment: successful, or pending until authenticated
        opt paid
            S->>W: invoice.paid
            W->>D: contact_role: the same date again
        end
    else declined
        A->>S: cancel subscription
        A-->>B: 400 payment-failed, not logged in, no welcome email
        S->>W: 5. invoice.created, invoice.updated
        W->>D: payment: cancelled
    end
```

**Paid.** The request of step 4 grants the membership. The payment row is
written only by the webhook: in a run where the webhook app rejected every
event, the join ended with a member and no payment row.

**Needs authentication.** Step 4 answers with `paymentClientSecret` as well,
and the browser authenticates the payment with it. The contact is a member
while the payment is pending. What follows a completed or an abandoned
authentication is in [Stripe](../stripe.md#starting-a-contribution); neither
was run for a join.

**Declined.** The writes above the branch have happened, so the contact exists
with a customer and a saved card, an empty contribution and no membership. This
is the "saved payment method only" state from
[Contact states](../README.md#contact-states). The link in the email is used
up: a second click waits ten seconds and answers 500, because `signup_flow`
stays locked and was never linked to the contact.

## If a step does not finish

| Stops after                       | What is left                                                                | What clears it                                                                                              |
| --------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Step 1 or 2: the visitor leaves   | `signup_flow`, `payment_flow`, an unused SetupIntent                        | `database clean` removes the rows after one and seven days (from the code). The SetupIntent stays at Stripe |
| Step 3: the email is never opened | The same                                                                    | The same                                                                                                    |
| Step 4, payment declined          | A contact with a saved card and no contribution, and a locked `signup_flow` | Nothing in this flow                                                                                        |
| Step 4, before step 5             | A member without a payment row                                              | The webhook. Stripe repeats an event the webhook app did not accept                                         |

Every signup endpoint accepts five requests a minute from one address and
answers 429 after that.

## Stripe events of a join

In the order Stripe created them. beabee subscribes only to the events it
handles; a local stack receives all of them.

| Event                                                             | Paid   | Declined   | Needs authentication | What beabee does                                                                                    |
| ----------------------------------------------------------------- | ------ | ---------- | -------------------- | --------------------------------------------------------------------------------------------------- |
| `customer.created`, `payment_method.attached`, `customer.updated` | yes    | yes        | yes                  | Not subscribed                                                                                      |
| `payment_intent.*`, `charge.*`                                    | yes    | yes        | yes                  | Not subscribed                                                                                      |
| `invoice.payment_failed`                                          | –      | yes        | yes                  | Activity "payment failed"                                                                           |
| `invoice.payment_action_required`                                 | –      | –          | yes                  | Not subscribed                                                                                      |
| `invoice.created`                                                 | paid   | open       | open                 | Creates the payment row                                                                             |
| `invoice.finalized`                                               | yes    | yes        | yes                  | Not subscribed                                                                                      |
| `invoice.paid`                                                    | yes    | –          | –                    | Membership date, activity "payment successful"                                                      |
| `customer.subscription.created`                                   | active | incomplete | incomplete           | Not subscribed                                                                                      |
| `invoice.updated`                                                 | –      | void       | –                    | Payment row becomes cancelled                                                                       |
| `invoice.voided`                                                  | –      | yes        | –                    | Activity "payment cancelled"                                                                        |
| `customer.subscription.updated`                                   | –      | expired    | –                    | Looks for a contact with that subscription and finds none, because a declined start never stores it |
