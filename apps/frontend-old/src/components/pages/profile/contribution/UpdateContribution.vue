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
      :start-flow="handleStartFlow"
      :complete-flow="handleCompleteFlow"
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
  type ContentPaymentData,
  type ContactContributionData,
  ContributionPeriod,
  ContributionType,
  MembershipStatus,
  PaymentMethod,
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
  amount: newContribution.amount,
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
 */
async function applyContributionChange(
  change: () => Promise<ContactContributionData>
) {
  try {
    contribution.value = await change();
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

async function handleStartFlow(completeUrl: string) {
  if (isAutoActiveMember.value) {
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
    return {};
  } else {
    return await client.contact.contribution.start('me', {
      amount: newContribution.amount,
      period: newContribution.period,
      payFee:
        newContribution.payFee &&
        newContribution.period === ContributionPeriod.Monthly,
      prorate:
        newContribution.prorate &&
        newContribution.period === ContributionPeriod.Annually,
      paymentMethod: newContribution.paymentMethod,
      completeUrl,
    });
  }
}

async function handleCompleteFlow(paymentFlowId: string) {
  await applyContributionChange(() =>
    client.contact.contribution.completeStart('me', paymentFlowId)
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
