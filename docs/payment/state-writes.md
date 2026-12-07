# State writes

Which step writes which stored field. One table per flow, one row per step in
the order the steps run. A dash means the step leaves the field alone, "null"
means it clears it.

The fields:

- **Contribution**, `contact_contribution`: `provider`, `period`,
  `monthlyAmount`, `payFee`, `subscriptionId`, `nextAmount`, `cancelledAt`
- **Account**, `contact_payment_account`: `customerId`, `mandateId`, `method`
- **Membership**, `contact_role` of type `member`: `dateExpires`
- **Payment**, `payment`: one row per invoice

## Joining with a contribution, Stripe

The steps are described in [Joining with a contribution](./flows/join.md).
Observed in a run whose first payment succeeded.

| Step                                                     | provider | period | monthlyAmount | payFee | subscriptionId | nextAmount | cancelledAt | customerId | mandateId | method | Membership                   | Payment     |
| -------------------------------------------------------- | -------- | ------ | ------------- | ------ | -------------- | ---------- | ----------- | ---------- | --------- | ------ | ---------------------------- | ----------- |
| `ContactsService.createContact`                          | null     | null   | null          | null   | null           | null       | null        | –          | –         | –      | –                            | –           |
| `PaymentService.processPaymentFlow`, before the provider | –        | –      | –             | null   | null           | null       | null        | null       | null      | set    | –                            | –           |
| `StripeProvider.updatePaymentMethod`                     | –        | –      | –             | –      | –              | –          | –           | set        | set       | –      | –                            | –           |
| `StripeProvider.processUpdateContribution`               | –        | –      | –             | set    | set            | null       | –           | –          | –         | –      | –                            | –           |
| `PaymentService.processPaymentFlow`, after the provider  | –        | –      | –             | –      | –              | –          | null        | –          | –         | –      | –                            | –           |
| `PaymentService.recordContributionResult`                | set      | set    | set           | –      | –              | –          | –           | –          | –         | –      | period end plus grace period | –           |
| Webhook `invoice.created`                                | –        | –      | –             | –      | –              | –          | –           | –          | –         | –      | –                            | row created |
| Webhook `invoice.paid`                                   | –        | –      | –             | –      | –              | –          | –           | –          | –         | –      | the same date                | –           |

**A declined first payment** stops inside `StripeProvider.processUpdateContribution`,
before it writes. The rows above it have run, the rows below it have not: the
account keeps the customer and the card, the contribution stays empty.

**A first payment that needs authentication** runs every row down to
`recordContributionResult`. `invoice.paid` arrives only when the member has
authenticated the payment.
