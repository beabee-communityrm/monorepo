<template>
  <div>
    <AppHeading>{{ t('contribution.paymentMethod') }}</AppHeading>

    <PaymentMethod class="mb-4" :source="paymentSource" />

    <PaymentFlowForm
      id="profile-update-payment-source"
      :title="changeLabel"
      :button-text="changeLabel"
      :stripe-public-key="stripePublicKey"
      :flow-data="paymentData"
      :payment-method="paymentSource.method"
      setup-only
      :start-flow="handleStartPaymentUpdate"
      :complete-flow="handleCompletePaymentUpdate"
    />
  </div>
</template>

<script lang="ts" setup>
import {
  type CompletePaymentFlowV2Data,
  type ContactContributionData,
  type PaymentFlowParamsV2,
  type PaymentFlowResult,
  type PaymentSource,
  type PaymentSourceManual,
} from '@beabee/beabee-common';
import { PaymentRequiresActionError } from '@beabee/client';
import { AppHeading, addNotification } from '@beabee/vue';

import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

import PaymentFlowForm from '#components/forms/PaymentFlowForm.vue';
import { PaymentMethod } from '#components/payment';
import type { PaymentFlowFormData } from '#type/payment-flow-form-data';
import { client } from '#utils/api';
import { handlePaymentNextAction } from '#utils/payment';

const { t } = useI18n();

const props = defineProps<{
  stripePublicKey: string;
  paymentSource: Exclude<PaymentSource, PaymentSourceManual>;
  paymentData: PaymentFlowFormData;
}>();

const contribution = defineModel<ContactContributionData>({ required: true });

const changeLabel = computed(() =>
  t(`paymentMethods.${props.paymentSource.method}.changeLabel`)
);

/**
 * Refetch the contribution until it shows another payment method. Stripe
 * tells the API of an authenticated one a moment after the member is done
 */
async function refetchReplacedPaymentSource() {
  const previousSource = JSON.stringify(props.paymentSource);
  for (let attempt = 0; attempt < 10; attempt++) {
    contribution.value = await client.contact.contribution.get('me');
    if (JSON.stringify(contribution.value.paymentSource) !== previousSource) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

/**
 * Replace the payment method. Stripe replaces it with the request, or once
 * the member has authenticated the new one, GoCardless has the member set up
 * a mandate first
 */
async function handleStartPaymentUpdate(
  payment: PaymentFlowParamsV2
): Promise<PaymentFlowResult | undefined> {
  try {
    const result = await client.contact.paymentMethod.update('me', {
      payment,
    });
    if (!('type' in result)) {
      return result;
    }
    contribution.value = result;
  } catch (err) {
    if (!(err instanceof PaymentRequiresActionError)) {
      throw err;
    }
    await handlePaymentNextAction(err.clientSecret, props.stripePublicKey);
    await refetchReplacedPaymentSource();
  }

  addNotification({
    title: t('contribution.updatedPaymentSource'),
    variant: 'success',
  });
}

async function handleCompletePaymentUpdate(
  paymentFlow: CompletePaymentFlowV2Data
) {
  contribution.value = await client.contact.paymentMethod.completeUpdate(
    'me',
    paymentFlow
  );

  addNotification({
    title: t('contribution.updatedPaymentSource'),
    variant: 'success',
  });
}
</script>
