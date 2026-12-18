# Joining by GoCardless

A visitor without an account fills in the join form, sets up a direct debit
on GoCardless's pages and confirms their email address. This page follows that
one path through every part of beabee it touches. Nothing about the contact
exists until the email address is confirmed: the contact, the mandate's place
on their account and the subscription all come from that one request.

Both frontends join this way. [Contributions and payments](../../README.md)
explains what a recurring contribution is, and [GoCardless](../../gocardless.md)
what is particular to GoCardless after the join. A visitor who pays through
Stripe stays on the join form, see
[Joining with a confirmation token](./join.md). GoCardless takes no one-time
contributions, so a visitor can only join with a recurring one.

A statement marked "from the code" or "from production logs" was not seen in a
run, see [Flows](../../README.md#flows). The run filled in GoCardless's pages
in its sandbox. GoCardless's events do not reach a local instance, so what
they cause is from the code.

## Sequence

The arrows into the database name the table and the fields a step writes. The
numbered lines are the steps the rest of the page refers to.

```mermaid
sequenceDiagram
    participant B as Browser
    box beabee
        participant A as API app
        participant D as Database
        participant W as Webhook app
    end
    participant G as GoCardless

    Note over B,G: 1. The visitor submits the join form
    B->>A: POST /signup (email, amount, period,<br/>payment: method and returnUrl)
    A->>D: payment_flow
    A->>G: create redirect flow that returns to returnUrl
    A->>D: payment_flow: paymentFlowId, the redirect flow
    A->>D: signup_flow
    A-->>B: 200, redirectUrl
    Note over B,G: 2. The direct debit is set up on GoCardless's pages
    B->>G: name, address and bank account
    G-->>B: redirect to returnUrl with redirect_flow_id
    Note over B,G: 3. The confirmation email is requested
    B->>A: POST /signup/complete (payment: id, the redirect flow)
    A-->>B: 204, confirmation email sent
    Note over B,G: 4. The visitor confirms the email address
    B->>A: POST /signup/confirm-email (link from the email)
    A->>D: lock signup_flow, payment_flow: taken
    A->>G: complete redirect flow
    alt the direct debit was set up
        G-->>A: customer and mandate
        A->>G: read customer
        A->>D: contact, empty contact_contribution
        A->>D: contact_payment_account: method,<br/>customerId, mandateId
        A->>G: create subscription
        A->>D: contact_contribution: provider, period, monthlyAmount,<br/>payFee, subscriptionId
        A->>D: contact_role: member until the charge date<br/>of the second payment
        A->>D: signup_flow: contactId, confirmedAt
        A-->>B: 200, logged in, welcome email sent
    else the visitor did not finish GoCardless's pages
        G-->>A: 422, not completed
        A->>D: contact, empty contact_contribution
        A->>D: signup_flow: contactId, confirmedAt
        A-->>B: 200 with paymentError failed, logged in,<br/>"contribution didn't start" email sent
    end
    Note over B,G: 5. GoCardless collects the first payment
    G->>W: payment confirmed or failed, days later
    Note over W: payment stored, membership extended<br/>or cut back (from the code)
```

**The visitor leaves the join form.** Step 1 answers with the URL of
GoCardless's pages, and GoCardless sends the visitor back to the `returnUrl`
of the request with the ID of the redirect flow. Both frontends name their
page `/join/complete`, which sends step 3 and shows the "confirm your email"
page. A `returnUrl` that is not on a trusted origin answers step 1 with 400.

**The name comes from GoCardless** if the join form sent none: the contact
gets the name the visitor entered on GoCardless's pages. A name from the join
form is kept (from the code).

**The membership starts before the first payment.** The subscription is
created in step 4, and GoCardless collects its first payment a few days
later. The contact is logged in and a member at once, until the charge date
of the second payment. No payment is stored until GoCardless reports one.

**The confirmation email is sent without asking GoCardless.** Step 3 only
finds the signup by the ID of the redirect flow. Whether the direct debit was
set up is asked in step 4.

**A visitor who never returns** from GoCardless's pages gets no email, so
there is no link to open and nothing more happens.

**A visitor who returns without finishing GoCardless's pages** gets the
confirmation email, as step 3 does not ask. Step 4 then answers 200 with
`paymentError: failed`. The signup still finishes: the visitor is logged in as
a contact without a membership, a contribution or an account at GoCardless.
The "contribution didn't start" email takes the place of the welcome email.

**An ID that no signup has** answers step 3 with 404.

**A second request with the link** answers 200 without `paymentError`. It
logs in again for five minutes after the first, and not later.

**A one-time contribution** in the request of step 1 answers 400 `bad-request`
and stores nothing.

**A join that is not finished** leaves `signup_flow` and `payment_flow`.
`database clean` removes the rows after one and seven days (from the code).

**The signup endpoints share one allowance** of five requests a minute from
one address. A sixth request to any of them is answered 429.
