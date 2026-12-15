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
      :start-flow="handleStartPaymentUpdate"
      :complete-flow="handleCompletePaymentUpdate"
    />
  </div>
</template>

<script lang="ts" setup>
import {
  type ContactContributionData,
  type PaymentFlowResult,
  type PaymentSource,
  type PaymentSourceManual,
} from '@beabee/beabee-common';
import { AppHeading, addNotification } from '@beabee/vue';

import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

import PaymentFlowForm from '#components/forms/PaymentFlowForm.vue';
import { PaymentMethod } from '#components/payment';
import type { PaymentFlowFormData } from '#type/payment-flow-form-data';
import { client } from '#utils/api';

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

async function handleStartPaymentUpdate(
  completeUrl: string
): Promise<PaymentFlowResult> {
  return await client.contact.paymentMethod.update('me', completeUrl);
}

async function handleCompletePaymentUpdate(paymentFlowId: string) {
  contribution.value = await client.contact.paymentMethod.completeUpdate(
    'me',
    paymentFlowId
  );

  addNotification({
    title: t('contribution.updatedPaymentSource'),
    variant: 'success',
  });
}
</script>
