# Joining with a contribution

A visitor without an account fills in the join form, pays by card through
Stripe, and confirms their email address. This page follows that one path
through every part of beabee it touches. Nothing about the contact exists
until the email address is confirmed: the contact, the Stripe customer and the
subscription are all created by that one request.

What a contribution is, and the rules every start follows, are in
[Contributions and payments](../README.md). What every field ends up as is in
[State writes](../state-writes.md).

## How this page was checked

Each statement here is one of:

- **Observed.** A join was run against Stripe in test mode, and the rows of
  every table below were read after each step. Three runs: the first payment
  succeeds, is declined, and needs authentication.
- **From the code.** Read from the functions named, not seen in a run. These
  are marked.

## Parts involved

| Part        | What it is                                                                                                             |
| ----------- | ---------------------------------------------------------------------------------------------------------------------- |
| Browser     | The pages `/join`, `/join/complete` and `/join/confirm-email/:id`, in both frontends                                   |
| API app     | `SignupController`, which calls `SignupService`, `PaymentFlowService`, `PaymentService`, `StripeProvider`              |
| Webhook app | `apps/webhooks`, which hands each Stripe event to `StripeWebhookEventHandler`                                          |
| Database    | `signup_flow`, `payment_flow`, `contact`, `contact_contribution`, `contact_payment_account`, `contact_role`, `payment` |
| Stripe      | SetupIntent, customer, payment method, subscription, invoice                                                           |

## Sequence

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
    A->>D: name onto payment_flow
    A-->>B: 204, confirmation email sent
    B->>A: 4. POST /signup/confirm-email (link from the email)
    A->>D: lock signup_flow and payment_flow
    A->>S: read SetupIntent and card
    A->>D: contact, empty contribution
    A->>S: create customer, attach card, make it the default
    A->>D: account: customer, card
    A->>S: create subscription, charged at once
    A->>D: contribution, membership
    A-->>B: logged in, where to go next
    S->>W: 5. invoice.created, invoice.paid
    W->>D: payment, membership date
```

## Steps

"Writes" lists table and fields. A dash means the step writes nothing there.

### 1. `POST /signup`

|         |                                                                                                                                                                                                              |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Code    | `SignupController.startSignup` → `SignupService.startSignupWithPayment` → `PaymentFlowService.startPaymentFlow` → `StripeFlowProvider.setupPaymentFlow`                                                      |
| Writes  | `payment_flow`: the form (amount, period, fee choice) and the payment method, then `paymentFlowId` = the SetupIntent's ID. `signup_flow`: email, name, newsletter choice, URLs, the link to the payment flow |
| Stripe  | A SetupIntent without a customer                                                                                                                                                                             |
| Answers | 200 with the client secret                                                                                                                                                                                   |

### 2. The browser confirms the SetupIntent

`StripePaymentForm` calls `stripe.confirmSetup`. beabee is not involved. The
card exists at Stripe, attached to no customer, and Stripe sends the browser to
`/join/complete`.

### 3. `POST /signup/complete`

|         |                                                                                                                                                                                 |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code    | `SignupController.completeSignup` → `SignupService.advanceSignupWithPayment`                                                                                                    |
| Writes  | `payment_flow.params`: first name, last name, VAT number                                                                                                                        |
| Stripe  | –                                                                                                                                                                               |
| Sends   | The `confirm-email` email with the link to step 4. An address that belongs to an active member gets `email-exists-login` or `email-exists-set-password` instead (from the code) |
| Answers | 204                                                                                                                                                                             |

### 4. `POST /signup/confirm-email`

Everything happens here, in this order, inside
`SignupService.confirmSignup` → `finalizeSignup`:

| #   | Code                                               | Writes                                                                                                                                                                                         | Stripe                                                                                  |
| --- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| a   | `finalizeSignup`                                   | `signup_flow.processing` = true. A second request for the same flow waits for the first                                                                                                        | –                                                                                       |
| b   | `findExistingContact`                              | – (refuses an active member who starts a contribution, from the code)                                                                                                                          | –                                                                                       |
| c   | `PaymentFlowService.completePaymentFlowAndGetData` | `payment_flow.processing` = true                                                                                                                                                               | Reads the SetupIntent and the card's billing address                                    |
| d   | `ContactsService.createContact`                    | `contact`, `contact_profile`, an empty `contact_contribution` row, newsletter rows. Activity "contact created", admin email `new-member`                                                       | –                                                                                       |
| e   | `PaymentService.processPaymentFlow`                | `contact_payment_account`: a row for Stripe with `method`, no customer yet                                                                                                                     | –                                                                                       |
| f   | `StripeProvider.updatePaymentMethod`               | `contact_payment_account`: `customerId`, `mandateId`                                                                                                                                           | Customer created, card attached and made the customer's default, billing address copied |
| g   | `StripeProvider.processUpdateContribution`         | `contact_contribution`: `subscriptionId`, `payFee`                                                                                                                                             | Subscription created and charged at once. A declined payment deletes it again           |
| h   | `PaymentService.recordContributionResult`          | `contact_contribution`: `provider`, `period`, `monthlyAmount`. `contact_role`: member until the end of the paid period plus the grace period. Activity "contribution started", newsletter sync | –                                                                                       |
| i   | `finalizeSignup`                                   | `signup_flow.contactId`, `loginOnConfirm`. Email `welcome`                                                                                                                                     | –                                                                                       |
| j   | `confirmSignup`, `SignupController.confirmEmail`   | `signup_flow.confirmedAt`. The session is logged in                                                                                                                                            | –                                                                                       |

Answers 200 with `postConfirmUrl`, and with `paymentClientSecret` when the
first payment needs authentication.

### 5. Webhooks

Stripe reports the invoice about a second after step 4 answers.

| Event             | Handler                | Writes                                                                                        |
| ----------------- | ---------------------- | --------------------------------------------------------------------------------------------- |
| `invoice.created` | `handleInvoiceCreated` | `payment`: a row for the invoice, with the invoice's status                                   |
| `invoice.paid`    | `handleInvoicePaid`    | `contact_role`: the same date step 4 wrote, so nothing changes. Activity "payment successful" |

The payment is stored only by the webhook. In a run where the webhook app
rejected every event, the join ended with a member and no payment row.

## What each outcome leaves behind

Observed, read after the webhooks had arrived.

|                  | Paid                                 | Declined                                                   | Needs authentication                  |
| ---------------- | ------------------------------------ | ---------------------------------------------------------- | ------------------------------------- |
| Answer of step 4 | 200                                  | 400 `payment-failed` with the decline code                 | 200 with `paymentClientSecret`        |
| Contact          | Created, logged in                   | Created, not logged in                                     | Created, logged in                    |
| Contribution     | Stripe, amount, period, subscription | Empty                                                      | Stripe, amount, period, subscription  |
| Account          | Customer and saved card              | Customer and saved card                                    | Customer and saved card               |
| Membership       | Until period end plus grace period   | None                                                       | Until period end plus grace period    |
| Payment row      | Successful                           | Cancelled                                                  | Pending                               |
| `welcome` email  | Sent                                 | Not sent                                                   | Sent                                  |
| `signup_flow`    | Linked to the contact, confirmed     | Locked, not linked                                         | Linked to the contact, confirmed      |
| At Stripe        | Subscription active, invoice paid    | Subscription expired, invoice void, card still the default | Subscription incomplete, invoice open |

**Declined** is the "saved payment method only" state from
[Contact states](../README.md#contact-states). The contact exists but the link
in the email is used up: a second click waits ten seconds and answers 500,
because the flow stays locked and was never linked to the contact.

**Needs authentication** continues in the browser, which authenticates the
payment with the client secret. What follows a completed or an abandoned
authentication is in [Stripe](../stripe.md#starting-a-contribution); neither
was run for a join.

## If a step does not finish

| Stops after                       | What is left                                                                | What clears it                                                                              |
| --------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Step 1 or 2: the visitor leaves   | `signup_flow`, `payment_flow`, an unused SetupIntent                        | `database clean` removes the rows after one and seven days. The SetupIntent stays at Stripe |
| Step 3: the email is never opened | The same                                                                    | The same                                                                                    |
| Step 4, payment declined          | A contact with a saved card and no contribution, and a locked `signup_flow` | Nothing in this flow                                                                        |
| Step 4, before step 5             | A member without a payment row                                              | The webhook. Stripe repeats an event the webhook app did not accept                         |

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

## Over time

Seconds are from one observed run.

| When                  | Visitor                      | Stripe                                      | Payment row   | Contribution       | Membership                         |
| --------------------- | ---------------------------- | ------------------------------------------- | ------------- | ------------------ | ---------------------------------- |
| 0 s                   | Sends the join form          | SetupIntent                                 | –             | –                  | –                                  |
| 1 s                   | Enters the card              | Card saved, no customer                     | –             | –                  | –                                  |
| 4 s                   | Lands on `/join/complete`    | –                                           | –             | –                  | –                                  |
| Later                 | Clicks the link in the email | Customer, subscription active, invoice paid | –             | Stripe, monthly, 5 | Until period end plus grace period |
| 1.5 s after the click | –                            | Events delivered                            | Successful, 5 | Unchanged          | Unchanged                          |
| One month on          | –                            | Renewal invoice                             | A second row  | Unchanged          | A month later                      |

The last row is not observed for a join: a contact created by a join cannot
follow a Stripe test clock. The same state one month on is covered by the
logged-in start.

## Tests

| Covers                                          | Test                                                                                              |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Paid join: contact, contribution, card, payment | Stripe suite, `signup.test.ts`: "creates and charges a contributor when their email is confirmed" |
| Renewal a month after a start                   | Stripe suite, `contribution.test.ts`: "starts a monthly contribution and renews it a month later" |
| The join pages in a browser                     | Browser suite, `signup-onetime.spec.ts`, for a one-time donation only                             |

No test covers a declined join, a join that needs authentication, or a second
click on the confirmation link.
