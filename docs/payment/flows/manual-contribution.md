# Recording a manual contribution

A manual contribution is a recurring contribution that is paid outside beabee,
for example by bank transfer. An admin records it. beabee collects nothing for
it, stores no payments for it and does not touch the membership. This page
follows the three requests an admin has for it through every part of beabee
they touch. Stripe only appears where the contact had something there that the
request releases.

[Contributions and payments](../README.md) explains what a recurring
contribution is.

A statement marked "from the code" or "from production logs" was not seen in a
run, see [Flows](../README.md#flows).

## Sequence

The arrows into the database name the table and the fields a request writes.
The three requests are independent of each other. All three are for admins
only.

```mermaid
sequenceDiagram
    participant B as Browser
    box beabee
        participant A as API app
        participant D as Database
        participant W as Webhook app
    end
    participant S as Stripe

    Note over B,S: An admin sets a manual contribution
    B->>A: POST /contact/:id/contribution (amount, period,<br/>payment: method manual, source, reference)
    alt a subscription pays for the membership
        A-->>B: 400 cant-update-contribution
    else no manual contribution yet
        A->>D: payment_flow
        opt a saved payment method at Stripe, or a subscription<br/>there that no longer pays for a membership
            A->>S: detach payment method, cancel subscription
            A->>D: contact_payment_account of Stripe:<br/>mandateId and method cleared
            S->>W: payment_method.detached,<br/>customer.subscription.deleted
            Note over W: nothing written
        end
        A->>D: contact_contribution: subscriptionId, payFee,<br/>nextAmount and cancelledAt cleared
        A->>D: contact_payment_account of manual: method,<br/>mandateId (source), customerId (reference)
        A->>D: contact_contribution: provider manual,<br/>period, monthlyAmount
        A-->>B: 200, the contribution
    else a manual contribution
        A->>D: payment_flow
        A->>D: contact_payment_account of manual:<br/>mandateId (source), customerId (reference)
        A->>D: contact_contribution: period, monthlyAmount
        A-->>B: 200, the contribution
    end

    Note over B,S: An admin changes the amount or the period
    B->>A: PATCH /contact/:id/contribution (amount, period)
    A->>D: contact_contribution: period, monthlyAmount
    A-->>B: 200, the contribution

    Note over B,S: An admin removes the contribution
    B->>A: DELETE /contact/:id/contribution
    alt a subscription pays for the membership
        A-->>B: 400 cant-update-contribution
    else any other contact
        opt a saved payment method at Stripe, or a subscription<br/>there that no longer pays for a membership
            A->>S: detach payment method, cancel subscription
            A->>D: contact_payment_account of Stripe:<br/>mandateId cleared
            S->>W: payment_method.detached,<br/>customer.subscription.deleted
            Note over W: nothing written
        end
        A->>D: contact_payment_account of manual: removed
        A->>D: contact_contribution: provider, period, monthlyAmount,<br/>subscriptionId, payFee, nextAmount and cancelledAt cleared
        A-->>B: 204
    end
```

Each request adds a `contact.contribution.updated` entry to `activity_event`
and is passed on to the newsletter (from the code). No email is sent.

**Amount and period are required** when a manual contribution is set (from the
code).

**Setting a manual contribution leaves a row in `payment_flow`**, like every
start does. `database clean` removes it after seven days (from the code).

**The membership is the admin's job.** None of the three requests writes
`contact_role`: the admin sets the dates on the role, and nothing extends or
ends the membership of a manual contributor.

**The manual account says where the money comes from.** Source and reference
are optional. Setting a manual contribution again replaces both, and one that
is left out is cleared. The API reports them as the contact's payment source.

**Setting and removing are switches.** They release what the contact had, as
in [Switching to another kind of payment method](./switch-payment-method.md).
A subscription that pays for a membership has to be cancelled first. One whose
membership has run out is cancelled by the request. The account at Stripe
keeps its customer.

**Removing is for any contribution**, not only a manual one: it leaves the
contact without a provider, an amount or a period.

**The contact cannot change a manual contribution.** Their own `PATCH` is
answered with 400 `cant-update-contribution`. They can cancel it, which
removes the manual account, see
[Cancelling a recurring contribution](./cancel-contribution.md).

**Moving to an automatic contribution** is a start by the contact, see
[Starting a recurring contribution](./start-contribution.md). The manual
account is removed and the contact gets the "manual to automatic" email. A
contact who is a member first gets a subscription on the previous amount that
first charges on the Renewal Date. The new amount is then applied like any
change of amount, see
[Changing the amount or the period](./update-contribution.md).

**A manual contribution can come with a new contact.** `POST /contact` takes
the same contribution object (from the code).

**`manual` is a payment method like card or direct debit**, and the manual
account records it as the kind it holds. It is only accepted in this payment
object: requests that set up a payment method at a provider refuse it, and it
cannot be offered on the join form (from the code).
