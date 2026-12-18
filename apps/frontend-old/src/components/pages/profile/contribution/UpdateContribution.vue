<template>
  <div>
    <AppHeading>{{ buttonText }}</AppHeading>

    <p v-if="isManualActiveMember" class="mb-3">
      {{
        t('contribution.manualPayment', {
          source:
            (contribution.paymentSource?.method === PaymentMethod.Manual &&
              contribution.paymentSource.source) ||
            t('contribution.manualPaymentSource'),
        })
      }}
    </p>

    <AppNotification
      v-if="contribution.nextAmount && contribution.nextAmountPending"
      variant="info"
      :title="
        t('contribution.nextAmountPending', {
          nextAmount: n(contribution.nextAmount, 'currency'),
        })
      "
      :icon="faInfoCircle"
      class="mb-4"
    />
    <AppNotification
      v-else-if="contribution.nextAmount && contribution.renewalDate"
      variant="info"
      :title="
        t('contribution.nextAmountChanging', {
          nextAmount: n(contribution.nextAmount, 'currency'),
          renewalDate: formatLocale(
            contribution.renewalDate || new Date(),
            'PPP'
          ),
        })
      "
      :icon="faInfoCircle"
      class="mb-4"
    />

    <PaymentFlowForm
      id="profile-update-contribution"
      :title="t(`paymentMethods.${newContribution.paymentMethod}.setLabel`)"
      :button-text="buttonText"
      :stripe-public-key="paymentContent.stripePublicKey"
      :flow-data="paymentData"
      :payment-method="newContribution.paymentMethod"
      :start-flow="handleStartFlow"
      :complete-flow="handleCompleteFlow"
      :submit-without-flow="isAutoActiveMember ? handleUpdate : undefined"
    >
      <AppContribution
        v-model:amount="newContribution.amount"
        v-model:pay-fee="newContribution.payFee"
        v-model:period="newContribution.period"
        v-model:payment-method="newContribution.paymentMethod"
        :content="content"
        :payment-content="paymentContent"
        :show-period="showChangePeriod"
        :show-payment-method="!isAutoActiveMember"
        mode="contribution"
      />

      <ProrateContribution
        v-model="newContribution.prorate"
        :new-amount="newContribution.amount"
        :old-amount="contribution.amount || 0"
        :renewal-date="contribution.renewalDate || new Date()"
      />
    </PaymentFlowForm>

    <p
      v-if="paymentContent.taxRateRecurring !== null"
      class="mt-2 text-center text-sm"
    >
      {{ t('join.tax.included', { taxRate: paymentContent.taxRateRecurring }) }}
    </p>
  </div>
</template>
<script lang="ts" setup>
import {
  type CompletePaymentFlowV2Data,
  type ContentPaymentData,
  type ContactContributionData,
  ContributionPeriod,
  ContributionType,
  MembershipStatus,
  type PaymentFlowParamsV2,
  type PaymentFlowResult,
  PaymentMethod,
  calcPaymentFee,
} from '@beabee/beabee-common';
import { PaymentRequiresActionError } from '@beabee/client';
import { AppHeading, AppNotification, formatLocale } from '@beabee/vue';
import { addNotification } from '@beabee/vue/store/notifications';

import { faInfoCircle } from '@fortawesome/free-solid-svg-icons';
import { computed, reactive, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import AppContribution from '#components/contribution/AppContribution.vue';
import PaymentFlowForm from '#components/forms/PaymentFlowForm.vue';
import { currentUser } from '#store/currentUser';
import { client } from '#utils/api';
import { handlePaymentNextAction } from '#utils/payment';

import type { ContributionContent } from '../../../../type/contribution';
import ProrateContribution from './ProrateContribution.vue';

const { t, n } = useI18n();

const props = defineProps<{
  content: ContributionContent;
  paymentContent: ContentPaymentData;
}>();

const contribution = defineModel<ContactContributionData>({ required: true });

const newContribution = reactive({
  amount: 5,
  period: ContributionPeriod.Monthly,
  payFee: true,
  prorate: true,
  paymentMethod: PaymentMethod.StripeCard,
});

const paymentData = computed(() => ({
  email: currentUser.value ? currentUser.value.email : '',
  amount:
    newContribution.amount +
    (newContribution.payFee
      ? calcPaymentFee(newContribution, props.paymentContent.stripeCountry)
      : 0),
  period: newContribution.period,
}));

const isActiveMember = computed(
  () => contribution.value.membershipStatus === MembershipStatus.Active
);
const isExpiringMember = computed(
  () => contribution.value.membershipStatus === MembershipStatus.Expiring
);

const isManualActiveMember = computed(
  () =>
    isActiveMember.value && contribution.value.type === ContributionType.Manual
);
const isAutoActiveMember = computed(
  () =>
    isActiveMember.value &&
    contribution.value.type === ContributionType.Automatic
);

// Only non-active members and monthly manual contributors can change their period
// as otherwise proration gets complicated
const showChangePeriod = computed(
  () =>
    !isActiveMember.value ||
    (isManualActiveMember.value &&
      contribution.value.period !== ContributionPeriod.Annually)
);

const buttonText = computed(() =>
  isManualActiveMember.value
    ? t('contribution.updatePaymentType')
    : isActiveMember.value
      ? t('contribution.updateContribution')
      : isExpiringMember.value
        ? t('contribution.restartContribution')
        : t('contribution.startContribution')
);

/**
 * Apply a contribution change, authenticating its payment if Stripe asks for
 * it. Stripe applies the change once the payment succeeds and expires it if
 * it never does, so the contribution is refetched either way.
 * @returns Where the provider sends the member before it applies the change
 */
async function applyContributionChange(
  change: () => Promise<ContactContributionData | PaymentFlowResult>
): Promise<PaymentFlowResult | undefined> {
  try {
    const result = await change();
    if (!('type' in result)) {
      return result;
    }
    contribution.value = result;
  } catch (err) {
    if (!(err instanceof PaymentRequiresActionError)) {
      throw err;
    }
    try {
      await handlePaymentNextAction(
        err.clientSecret,
        props.paymentContent.stripePublicKey
      );
    } finally {
      contribution.value = await client.contact.contribution.get('me');
    }
  }
}

/** Change the contribution of a member whose payment method stays as it is */
async function handleUpdate() {
  await applyContributionChange(() =>
    client.contact.contribution.update('me', {
      amount: newContribution.amount,
      period: newContribution.period,
      payFee: newContribution.payFee,
      prorate: newContribution.prorate,
    })
  );

  addNotification({
    variant: 'success',
    title: t('contribution.updatedContribution'),
  });
}

/**
 * Start the contribution. Stripe starts it with the request, GoCardless has
 * the member set up a mandate first
 */
async function handleStartFlow(
  payment: PaymentFlowParamsV2
): Promise<PaymentFlowResult | undefined> {
  const redirect = await applyContributionChange(() =>
    client.contact.contribution.start('me', {
      amount: newContribution.amount,
      period: newContribution.period,
      payFee:
        newContribution.payFee &&
        newContribution.period === ContributionPeriod.Monthly,
      payment,
    })
  );
  if (redirect) {
    return redirect;
  }

  addNotification({
    variant: 'success',
    title: t('contribution.startedContribution'),
  });
}

async function handleCompleteFlow(paymentFlow: CompletePaymentFlowV2Data) {
  await applyContributionChange(() =>
    client.contact.contribution.completeStart('me', paymentFlow)
  );

  addNotification({
    variant: 'success',
    title: t('contribution.startedContribution'),
  });
}

watch(
  props,
  () => {
    newContribution.amount =
      contribution.value.amount || props.content.initialAmount;
    newContribution.period =
      contribution.value.period ||
      // Fallback to monthly if initial period is one-time
      (props.content.initialPeriod === 'one-time'
        ? ContributionPeriod.Monthly
        : props.content.initialPeriod);
    newContribution.payFee = props.content.showAbsorbFee
      ? contribution.value.payFee === undefined
        ? true
        : contribution.value.payFee
      : false;
    newContribution.prorate = true;
    const savedMethod = contribution.value.paymentSource?.method;
    newContribution.paymentMethod =
      savedMethod && savedMethod !== PaymentMethod.Manual
        ? savedMethod
        : props.content.paymentMethods[0];
  },
  { immediate: true }
);
</script>
