# Contributions and payments

Design note for how beabee records what a contact pays and which payment
provider collects it.

This page covers what holds for any payment provider. How each provider fills
the provider-specific steps is in [Stripe](./stripe.md) and
[GoCardless](./gocardless.md).

## The model

Two things describe a contact's payments. They are kept apart because they
change at different moments and for different reasons.

| Thing           | What it is                                                          | Per contact                 |
| --------------- | ------------------------------------------------------------------- | --------------------------- |
| Payment Account | The contact's identity at one payment provider                      | None, or one per provider   |
| Contribution    | The recurring amount the contact agreed to pay, and who collects it | Exactly one, possibly empty |

```mermaid
erDiagram
    CONTACT ||--o{ PAYMENT_ACCOUNT : "holds, one per provider"
    CONTACT ||--|| CONTRIBUTION : has
    CONTRIBUTION }o--o| PAYMENT_ACCOUNT : "is collected through"
```

**Payment Account.** The providers are the payment providers, Stripe and
GoCardless, and `manual`, which is beabee itself with no service behind it. An
account at a payment provider holds the provider's customer and, if the
contact saved one, a payment method. A manual account holds the reference and
the source an admin can enter for a manual contribution; both are optional. It
exists only as long as that contribution is collected: cancelling it, removing
it or switching to a payment provider removes the account. An account at a
payment provider needs no contribution: a contact who gave a one-time donation
has an account and nothing else.

An account also records the kind of payment method saved with it: card or
direct debit, for example, or `manual` for a manual account. At most one of a
contact's accounts has one, which the database enforces: saving a payment
method with one provider clears the kind from any other account. At a payment
provider the kind stays when the payment method itself is removed, as it is
on cancelling.

**Contribution.** The amount is stored per month. The period is monthly or
annually; an annual contribution is charged twelve times the monthly amount
once a year. A contact can choose to pay the provider's fee on top, for
monthly contributions only: the fee raises the charge, not the amount. The
contribution names the provider that collects it, and the contribution type
follows from that: no provider is None, `manual` is Manual, a payment provider
is Automatic. A Next Amount is an amount that has been agreed but
does not apply yet, because it starts at the next renewal or waits for a
payment to be authenticated.

## Contributions and membership

Membership is the `member` role and the date it expires. It is not part of the
payment model, on purpose: an admin can give a contact a membership without
any contribution.

An automatic contribution manages the membership for the contact, which is
what its name refers to:

- Starting the contribution grants the membership at once.
- Every payment the provider confirms extends it to the end of the period
  that payment covers, plus a grace period of 14 days.
- A first payment that is never completed revokes it again.
- Cancelling stops future payments and leaves the membership to run out on
  its expiry date.

A manual contribution manages nothing: an admin sets the membership dates.

**The membership is also the record of what has been paid for.** Nothing else
stores the date a contact has paid until, so payment code reads the role's
expiry date back. An admin who changes a membership's dates therefore changes
how the contact is charged. The role decides:

- **First charge.** A contribution started by a contact with an active
  membership is first charged 14 days before the membership expires, not at
  once. A membership an admin granted delays the first payment in the same way.
- **Amount or period change.** The subscription is amended while the
  membership is active, and cancelled and replaced when it is not.
- **Annual to monthly.** Refused while the membership is active.
- **Switching.** Refused while the membership is active and a subscription
  is running, see [Switching](#switching).
- **Manual to automatic.** With an active membership the new subscription
  starts on the previous amount, so the change can be prorated.
- **Joining.** A signup with a contribution is refused for a contact whose
  membership is active.

## The grace period

A renewal is charged on the day the paid period ends, and can take days to be
confirmed. The membership therefore lasts 14 days longer than the period that
was paid for, so it does not lapse while the next payment is on its way.

The 14 days are not kept apart: they are added into the expiry date when it is
written, and taken out again when the date is read.

**Writing.** The 14 days are added where a next payment is expected and has to
be waited for. A provider that reports the end of the paid period gets them
added to that date; one that only reports the date of the next charge gets
them counted from there. They are not added when no payment is on its way,
such as after a failed payment, or when an admin enters the date. Each
provider's document lists when it writes the expiry date and with what.

A confirmed payment only ever moves the date later. An admin sets it.

**Reading.** The Renewal Date is the expiry date minus 14 days, whoever wrote
it. The rest of the calculation covers memberships the subtraction cannot
handle:

- No Renewal Date for a contact who is not an active member or has no
  contribution.
- A membership without an expiry date renews one month from now if the
  contribution is monthly, and on the next anniversary of the membership's
  start if it is annual.
- The Renewal Date is never more than one period away. A later one is cut back
  to one month or one year from now.

**What the Renewal Date decides.**

- The date shown to the member as their next payment, unless they have
  cancelled.
- When a new subscription first charges a contact who is already a member.

**What follows from this.**

- A date written without the 14 days gives a Renewal Date two weeks too early.
  A member whose membership an admin set to end on 31 December and who starts
  an automatic contribution is first charged around 17 December, and at once
  if fewer than 14 days are left.
- The expiry date shown to members includes the 14 days. A member who cancels
  is told their membership ends two weeks after the period they paid for.
- The 14 days are fixed in code. A different value would not match the expiry
  dates already stored, so every Renewal Date would be off until the next
  payment rewrites the date.

## Contact states

| State                           | Contribution provider | Accounts                                        |
| ------------------------------- | --------------------- | ----------------------------------------------- |
| No payments                     | none                  | none                                            |
| One-time donor                  | none                  | at a payment provider, without a payment method |
| Saved payment method only       | none                  | at a payment provider, with a payment method    |
| Manual contributor              | `manual`              | manual                                          |
| Automatic contributor           | a payment provider    | at that provider, with a payment method         |
| Cancelled automatic contributor | a payment provider    | at that provider, without a payment method      |

Two things can be added to any of these states without changing it. A one-time
donation adds an account at the provider that takes it, so a manual
contributor can have one too. A contact
who moved from one provider to another keeps the old account, without its
payment method.

"Saved payment method only" is what a start leaves behind when the payment
method was saved and the first payment was then declined.

An automatic contributor normally has a subscription at the provider. Two
flows leave one without, still showing as an automatic contributor: a first
payment that is never completed, and a different kind of payment method saved
by a contributor who had cancelled or whose membership had run out.

A manual contributor who cancels, or who saves a payment method at a payment
provider, stays a manual contributor and loses the manual account.

## Principles

- **Every provider is handled the same way.** `manual` is a provider like
  Stripe and GoCardless: its class answers the same questions and does the
  same steps, and `PaymentService` has no rules of its own for one provider.
  What differs between providers is in their classes and their documents. Two
  things are particular to `manual`: an admin sets it with a request of its
  own, because nothing is set up at a provider, and a contact who moves from
  it to a payment provider gets an email.
- **A subscription that pays for a membership is never cancelled as a side
  effect.** Only cancelling ends it. Anything else that would replace it is
  refused, see [Switching](#switching).
- **`PaymentService` owns contributions and accounts.** A request changes
  them only through it and the provider classes it calls. Other code reads a
  contact's contribution by asking `PaymentService`, which returns it as a
  value of its own. Four things go to the tables directly: the
  reconcile command and permanent deletion write them, and contact filters and
  the newsletter sync read them. The newsletter sync reads the table itself so
  that it does not depend on `PaymentService`, which can then call it.
- **A contact does not carry its contribution.** Functions that need it take
  it as a parameter next to the contact. Only a query over many contacts joins
  it onto them: the contact list of the API, the exports, the bulk newsletter
  sync and the reconcile command. The API option
  `with=contribution` returns what beabee stores, for one contact or a list,
  and `with=paymentSource` asks the provider how the contact pays, for one
  contact only.
- **Payments are recorded from the provider, not from the request.** A request
  starts or changes a contribution at the provider. The payment itself is
  stored when the provider's webhook reports it, and that is also what extends
  the membership.
- **An account at a payment provider outlives the contribution.** It stays
  when a contact cancels or changes provider, so that deleting the contact
  still reaches the old customer and late events from the provider still find
  the contact. It is removed when the contact is permanently deleted or the
  provider reports the customer as deleted. A manual account has no customer
  behind it and goes when the contribution is cancelled, removed or switched.
- **One contribution per contact.** A contact cannot have two recurring
  contributions. One-time donations are separate and need no contribution.

## Flows

### Switching

A contact switches when what they have in place is replaced by something of
another kind. Three requests can do that:

- a start, or a change of payment method, with a different kind of payment
  method than the saved one, for example direct debit in place of a card
- an admin setting a manual contribution
- an admin removing the contribution

All three first release what the contact had:

```mermaid
flowchart TD
    start(["Request that switches"])
    collecting{"Subscription running and<br/>membership active?"}
    refused(["Refused: the contribution<br/>has to be cancelled first"])
    providers["The provider that collects the contribution and the one<br/>that holds the payment method remove what they hold:<br/>subscription, payment method, manual account"]
    contribution["Contribution: subscription, fee choice,<br/>Next Amount and cancellation cleared"]
    done(["The request goes on"])

    start --> collecting
    collecting -- "yes" --> refused
    collecting -- "no" --> providers --> contribution --> done
```

**A subscription whose membership has run out is failing.** It collects
nothing that keeps the contact a member, so the switch cancels it. No email is
sent for that cancellation.

**The refusal comes before anything is set up.** A start or a change of
payment method is refused at its first request, and checked again on
completion.

**Accounts at payment providers stay**, without their payment method.

### Starting a contribution

For a contact who is logged in. Joining differs as described at the end.

A start has two steps: the member first sets up a payment method at the
provider, then beabee creates the subscription on it. How the payment method
is set up, and whether the result of the first payment is known straight away,
is in each provider's document. Stripe can also start in one step, with a
token for payment details the browser has collected: see
[starting a contribution with a token](./stripe.md#starting-a-contribution-with-a-token).

```mermaid
sequenceDiagram
    participant B as Browser
    participant BE as beabee
    participant P as Provider

    B->>BE: POST /contact/me/contribution (amount, period, payment method)
    BE->>P: begin setting up a payment method
    BE-->>B: what the browser needs to continue
    B->>P: set up the payment method
    B->>BE: POST /contact/me/contribution/complete
    BE->>P: create the subscription on the payment method
    BE-->>B: the contribution
    P->>BE: webhook: payment confirmed
    Note over BE: payment stored, membership extended
```

**How the request says what it is paid with.** There are two request bodies,
and a body that mixes them is refused:

| Request body                               | Accepted for                                                               | Answer                                                                |
| ------------------------------------------ | -------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `payment`, an object that names the method | GoCardless direct debit, manual, Stripe card, SEPA direct debit and PayPal | A redirect URL for GoCardless, the contribution for manual and Stripe |
| `paymentMethod` and `completeUrl`          | Every payment method a provider sets up                                    | What the browser needs to set up the payment method                   |

A payment object carries what its method needs:
`{ "method": "gc_direct-debit", "returnUrl": "…" }`,
`{ "method": "manual", "source": "…", "reference": "…" }` or
`{ "method": "s_card", "token": "…" }`. A return URL has to be on a trusted
origin. The same two bodies, without amount and period,
[change the payment method](#changing-the-payment-method).

A payment that sends the member to the provider is stored with what it is for
and what it was started with. The complete request only sends the ID the
provider handed back, and is finished the way the stored payment was started.

**Completing the start.** The request is locked to its payment method setup,
so a second submit does nothing. Then:

```mermaid
flowchart TD
    start(["Member returns with a payment method set up"])
    same{"Saved payment method<br/>of the same kind?"}
    endOld["What the contact had is released,<br/>see Switching"]
    save["Account: created at this provider if there is none,<br/>new payment method saved in place of the previous one"]
    member{"Is the contact<br/>a member?"}
    now["Subscription created,<br/>charges as soon as the provider can"]
    later["Subscription created,<br/>first charges on the Renewal Date"]
    record["Contribution: records the provider, period,<br/>amount, subscription and whether the fee is paid"]
    grant["Membership: granted or extended"]

    start --> same
    same -- "no: different kind, or none" --> endOld --> save
    same -- "yes" --> save
    save --> member
    member -- "no" --> now --> record
    member -- "yes" --> later --> record
    record --> grant
```

A member is first charged on the Renewal Date so that time already paid for is
not paid twice. A contact who was a manual contributor also gets the "manual
to automatic" email.

**The membership is granted before the first payment is confirmed.** A first
payment that then fails or is never completed removes it again; when and how
is provider-specific.

**Joining.** The contact does not exist yet. The payment method is set up in
the same way, and everything from step 2 on happens when the member confirms
their email address, straight after the contact is created.

### Changing the amount or the period

One request, `PATCH /contact/:id/contribution`, with the new amount and period.
No payment details are involved: the change uses the saved payment method.

A change ends in one of two ways. It **applies now**: the contribution records
the new amount straight away. Or it becomes the **Next Amount**: the
contribution keeps its amount and records the new one beside it, to be applied
when the payment that carries it is confirmed.

What decides between the two is whether the rest of the current period has to
be paid for at the new amount. A monthly contribution has nothing left to pay
for. An annual one has the difference for the whole months that remain, and
the member chooses whether to pay it now.

```mermaid
flowchart TD
    start(["Change requested"])
    allowed{"Saved payment method,<br/>and not annual to monthly<br/>as a member?"}
    refused(["Refused"])
    running{"Member with a<br/>running subscription?"}
    replace["Subscription: replaced by a new one,<br/>charged as at a start"]
    diff{"Difference to pay for<br/>the rest of the period?"}
    choice{"Member chose<br/>to pay it now?"}
    charge["Provider charges the difference"]
    now["Contribution: records the new amount"]
    next["Contribution: records the Next Amount"]

    start --> allowed
    allowed -- "no" --> refused
    allowed -- "yes" --> running
    running -- "no" --> replace --> now
    running -- "yes" --> diff
    diff -- "none, or too small to charge" --> now
    diff -- "yes" --> choice
    diff -- "a decrease" --> next
    choice -- "yes" --> charge --> now
    choice -- "no" --> next
```

Whichever way it ends:

- **The period is recorded at once**, also when the amount waits as a Next
  Amount.
- **A cancellation is cleared.** Changing a contribution that was cancelled
  restarts it.
- **The membership is extended** as at a start.
- **A decrease is never refunded.** It waits for the next renewal.

A Next Amount is applied when a payment for exactly that amount is confirmed,
which is the next renewal. Until then the member is shown both amounts.

**Annual to monthly** is refused for a member: the year is paid in advance,
and beabee has no rule for what happens to the months that remain. A member
can go from monthly to annual: the annual contribution starts when the current
month ends.

**A contact who is no longer a member**, or whose subscription is gone, gets a
new subscription on the saved payment method. That is a start without the
payment method step.

### Changing the payment method

Replaces the saved payment method. It has the same two-step shape as a start:
the member sets up the new payment method at the provider
(`PUT /contact/:id/payment-method`), then beabee completes the change
(`POST /contact/:id/payment-method/complete`). No amount or period is sent.
The request names the payment method in one of the
[two bodies of a start](#starting-a-contribution).

**A payment object replaces the payment method within the provider that has
the contribution.** A method of another provider is refused, and so is any
method for a contact without a contribution: at the request, before anything
is set up, and again on completion. To change provider the contact starts a
new contribution. A manual payment object replaces the source and reference of
a manual contribution without a second step, and a Stripe payment object
replaces the payment method without one.

What happens next depends on whether the new payment method is of the same
kind as the saved one, for example a card replacing a card. The member's pages
always ask for the same kind. The API also accepts a different one, which is a
[switch](#switching); a payment object only one of the same provider.

```mermaid
flowchart TD
    start(["Member returns with the new payment method set up"])
    same{"Same kind as the<br/>saved payment method?"}
    swap["Account: new payment method saved,<br/>previous one removed at the provider"]
    keep(["Contribution: unchanged.<br/>The next renewal is charged to the new payment method"])
    release["What the contact had is released,<br/>see Switching"]
    clear["Contribution: amount and period kept,<br/>provider becomes the new one"]
    save["Account: new payment method saved at its provider"]
    stopped(["No subscription is created"])

    start --> same
    same -- "yes" --> swap --> keep
    same -- "no" --> release --> clear --> save --> stopped
```

**A different kind of payment method creates no subscription.** A member
with a running subscription cannot switch, so this path is for a contributor
who had cancelled or whose membership has run out. Afterwards the contact
shows as an automatic contributor with their amount, but nothing is collected
until they change the amount or period, or start again.

Neither path changes the membership, sends an email or adds an entry to the
contact's activity.

How the subscription follows the new payment method is provider-specific.

### Cancelling

A contribution is cancelled in two ways: the member or an admin asks for it
(`POST /contact/:id/contribution/cancel`), or the provider reports that the
subscription has ended. Both end in the same place.

```mermaid
flowchart TD
    request(["Member or admin cancels"])
    report(["Provider reports the<br/>subscription as cancelled"])
    known{"Does the contribution<br/>still name that subscription?"}
    ignored(["Ignored"])
    provider["Provider: subscription cancelled,<br/>payment method removed"]
    contribution["Contribution: subscription and Next Amount cleared,<br/>marked as cancelled today.<br/>Provider, amount and period kept"]
    notify["Email to the contact and to the admins,<br/>entry in the contact's activity"]
    membership(["Membership: unchanged,<br/>runs out on its expiry date"])

    request --> provider
    report --> known
    known -- "no" --> ignored
    known -- "yes" --> provider
    provider --> contribution --> notify --> membership
```

**Cancelling does not end the membership.** The contact stays a member until
the expiry date, which is the end of the period they paid for plus the grace
period. Until then they show as an expiring member, and no Renewal Date is
shown.

**The contact stays an automatic contributor.** The contribution keeps its
provider, amount and period, so the type does not change. The account stays
too, without its payment method.

**beabee's own cancellation is not reported twice.** The contribution lets go
of the subscription as beabee cancels it, so the provider's report of that
cancellation finds no contribution for it and is ignored.

**The email depends on who cancelled.**

| Cancelled by                          | Email to the contact                    |
| ------------------------------------- | --------------------------------------- |
| Member or admin, through the API      | `cancelled-contribution-no-survey`      |
| Provider                              | `cancelled-contribution`                |
| Provider, after payments kept failing | `cancelled-contribution-payment-failed` |

Admins get `cancelled-member` in every case.

**Starting again** is a start like any other. The payment method was removed,
so the member sets one up again. While they are still a member the new
subscription first charges on the Renewal Date.

**The request is not checked.** Cancelling a manual contribution removes its
manual account, and with it the source and reference. Cancelling for a contact
without a contribution changes nothing. Both still mark the contribution as
cancelled and send the emails.

### One-time donations

A single payment that is not part of a contribution. It has the two-step shape
of a start: the donor sets up a payment method at the provider
(`POST /contact/:id/payment`, with the amount), then beabee completes the
donation (`POST /contact/:id/payment/complete`) and the provider charges it
there and then. Which providers take one-time donations is in their documents.
Stripe can also take a donation in one request, with a token for payment
details the browser has collected: see
[one-time donations with a token](./stripe.md#one-time-donations-with-a-token).

```mermaid
flowchart TD
    start(["Donor returns with a payment method set up"])
    account["Account: created at the provider if there is none"]
    charge["Provider charges the amount once"]
    paid(["Payment stored when the provider confirms it.<br/>The contact gets the donation email"])
    failed(["400 payment-failed.<br/>Payment stored as failed,<br/>the contact gets the failed-donation email"])

    start --> account --> charge
    charge -- "succeeded" --> paid
    charge -- "declined, or needs authentication" --> failed
```

**A donation changes neither the contribution nor the membership.** A
contributor who donates keeps their contribution as it is, and a donation does
not make anyone a member.

**The payment method is used once and not kept.** It does not replace the
saved payment method of a contributor, and the account of someone who only
donates never has one.

**The two steps have no authentication step.** A payment that would need the
donor to authenticate fails like a declined one. A donation with a token
offers the authentication instead.

**The fee option applies** as for a monthly contribution: it raises the charge.

**Who can donate.** Any contact, with or without a contribution. The provider
of the payment method they donate with has to take one-time donations; which
provider collects their contribution does not matter.

**Joining with a donation.** The contact is created and charged as soon as the
payment method is set up, before the email address is confirmed. That is the
opposite order to joining with a contribution. The confirmation email then
lets the donor finish setting up their account. If a contact with that address
already exists, the donation is added to them, and the name and password
entered with the signup are not applied.

### Renewals and failed payments

After a start nothing more comes from the member. The provider collects each
renewal by itself and reports what happened by webhook, and that report is the
only thing that stores a payment or extends a membership.

```mermaid
flowchart TD
    report(["Provider reports a payment"])
    ours{"For one of<br/>our accounts?"}
    ignored(["Ignored"])
    store["Payment: created or updated with<br/>status, amount and date"]
    result{"Result"}
    extend["Membership: extended to the end of<br/>the paid period plus the grace period"]
    next{"Amount equals<br/>the Next Amount?"}
    apply(["Contribution: the Next Amount<br/>becomes the amount"])
    done(["Nothing more"])
    failed(["Provider-specific"])

    report --> ours
    ours -- "no" --> ignored
    ours -- "yes" --> store --> result
    result -- "confirmed" --> extend --> next
    next -- "yes" --> apply
    next -- "no" --> done
    result -- "still open" --> done
    result -- "failed" --> failed
```

**A payment has one of five statuses**, whatever the provider calls them:

| Status     | Meaning                                          |
| ---------- | ------------------------------------------------ |
| Draft      | Announced by the provider, not yet due           |
| Pending    | Being collected                                  |
| Successful | Confirmed                                        |
| Failed     | Could not be collected                           |
| Cancelled  | Withdrawn or reversed before or after collection |

**No email is sent for a renewal**, whether it succeeds or fails.

**A failed renewal does not end the contribution.** The provider decides
whether and how often to try again, and the grace period keeps the member
active meanwhile. Only when the provider gives up and cancels the
subscription does beabee cancel the contribution, as described under
[Cancelling](#cancelling). What a failed payment does to the membership's
expiry date is provider-specific.

### Manual contributions

A contribution that is paid outside beabee, for example by bank transfer. An
admin records it; beabee collects nothing, stores no payments for it and does
not touch the membership. All four requests are for admins only.

| Request                                                    | Contribution                                 | Manual account                  |
| ---------------------------------------------------------- | -------------------------------------------- | ------------------------------- |
| `POST /contact/:id/contribution` with a manual payment     | Provider `manual`, with the amount and period | Set, with source and reference  |
| `PUT /contact/:id/payment-method` with a manual payment    | Amount and period kept                       | Set, with source and reference  |
| `PATCH /contact/:id/contribution` on a manual contribution | New amount and period                        | Unchanged                       |
| `DELETE /contact/:id/contribution`                         | No provider, no amount, no period            | Removed                         |

The `POST` is the same request that starts an automatic contribution. What
makes it manual is its payment object, `{ "method": "manual" }` with an
optional source and reference. It sets the contribution or replaces the one
that is there, and can also be sent along with a new contact in
`POST /contact`. The `PUT` replaces the source and reference of a manual
contribution, dropping one that is not sent. The API reports the contact's
payment source in the same shape, as long as the manual account exists.

`manual` is a payment method like card or direct debit, and the manual account
records it as the kind it holds. It is only accepted in this payment object:
requests that set up a payment method at a provider refuse it, and it cannot
be offered on the join form.

- **Amount and period are required.**
- **The membership is the admin's job.** They set its dates on the role;
  nothing extends or ends it for a manual contributor.
- **Setting and removing are switches.** They release what the contact had,
  see [Switching](#switching): a subscription that pays for a membership has
  to be cancelled first, and a saved payment method is removed at its
  provider.
- **The member cannot change a manual contribution.** Their change request is
  refused. What they can do is start an automatic contribution, which follows
  [Starting a contribution](#starting-a-contribution) and first charges on the
  Renewal Date. Their manual account is removed.

Setting, changing and removing the contribution are each added to the
contact's activity and passed on to the newsletter.

### Changes made at the provider

A subscription, payment method or customer can disappear at the provider
without beabee asking: a member cancels a direct debit at their bank, someone
deletes a customer in the provider's dashboard. The provider reports it by
webhook and beabee brings its own records in line.

| Gone at the provider             | What beabee does                                                         |
| -------------------------------- | ------------------------------------------------------------------------ |
| Subscription                     | Cancels the contribution, see [Cancelling](#cancelling)                  |
| Saved payment method             | Clears it from the account. The contribution is left as it is            |
| Customer                         | Removes the account                                                      |
| A first payment, never completed | Removes the membership and clears the subscription from the contribution |

A payment method that goes while a subscription is running is not treated as a
cancellation. The next renewal fails, and the contribution ends when the
provider gives up on it.

Which of these a provider reports is in its document. When webhooks were
missed, the reconcile command under [Operations](#operations) makes the same
repairs.

### Changing or deleting the contact

**A change of name or email address** is passed on to the provider that
collects the contribution or holds the saved payment method. Other accounts of
the contact are not updated.

**Deleting a contact for good** deletes their customer at that same provider,
which also ends its subscriptions there. beabee then removes the contribution
and all accounts. Payments are kept without a contact. A customer at another
provider is left behind.

## Operations

**Reconciling with the provider.**
`yarn backend-cli sync payment-service reconcile --fix <what>` compares
beabee's records with the provider's and repairs the difference. It only
reports what it would do unless `--danger` is given. `--contactIds` limits it
to some contacts; `--report` lists every payment difference.

| `--fix`            | Compares                                                              | Repairs                                                                                                              |
| ------------------ | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `subscriptions`    | The subscription of each contribution                                 | Cancelled: marks the contribution cancelled. Never started: clears it and removes the membership. Missing: clears it |
| `mandates`         | The saved payment method of each account                              | Detached or missing: clears it from the account                                                                      |
| `customers`        | The customer of each account                                          | Deleted or missing: removes the account and clears its subscription                                                  |
| `payments`         | Payments in the `--since` to `--until` range, and all unfinished ones | Sets the status, amount and date to the provider's                                                                   |
| `missing-payments` | The same range                                                        | Creates payments the provider has and beabee lacks                                                                   |

A repaired payment changes only the payment: no email, activity entry or
membership change follows. The command works for providers that can list
their objects in bulk, which each provider's document states.
