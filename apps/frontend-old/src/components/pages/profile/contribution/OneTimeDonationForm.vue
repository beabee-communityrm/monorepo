<template>
  <PaymentFlowForm
    id="profile-one-time-contribution"
    :button-text="t('homePage.makeOneTimeDonationButton')"
    :title="t(`paymentMethods.${formData.paymentMethod}.setLabel`)"
    :stripe-public-key="paymentContent.stripePublicKey"
    :flow-data="paymentFlowData"
    :payment-method="formData.paymentMethod"
    :start-flow="startDonationFlow"
  >
    <SectionTitle>{{ t('homePage.makeOneTimeDonationTitle') }}</SectionTitle>

    <AppContribution
      v-model:amount="formData.amount"
      v-model:pay-fee="formData.payFee"
      v-model:payment-method="formData.paymentMethod"
      :content="oneTimeContent"
      :payment-content="paymentContent"
      :show-period="false"
      period="one-time"
      mode="one-time"
    />
  </PaymentFlowForm>
  <p
    v-if="paymentContent.taxRateOneTime !== null"
    class="mt-2 text-center text-sm"
  >
    {{ t('join.tax.included', { taxRate: paymentContent.taxRateOneTime }) }}
  </p>
</template>
<script lang="ts" setup>
import {
  type ContentPaymentData,
  type PaymentFlowParamsV2,
  type PaymentFlowResult,
  PaymentMethod,
  calcPaymentFee,
} from '@beabee/beabee-common';
import { PaymentRequiresActionError } from '@beabee/client';
import { addNotification } from '@beabee/vue';

import { computed, reactive, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import AppContribution from '#components/contribution/AppContribution.vue';
import PaymentFlowForm from '#components/forms/PaymentFlowForm.vue';
import { currentUser } from '#store/currentUser';
import type { ContributionContent } from '#type/contribution';
import { client } from '#utils/api';
import { handlePaymentNextAction } from '#utils/payment';

import SectionTitle from '../SectionTitle.vue';

const props = defineProps<{
  content: ContributionContent;
  paymentContent: ContentPaymentData;
}>();

const { t } = useI18n();

const formData = reactive({
  amount: 5,
  payFee: true,
  paymentMethod: PaymentMethod.StripeCard,
});

// GoCardless takes no one-time payments
const oneTimeContent = computed(() => ({
  ...props.content,
  paymentMethods: props.content.paymentMethods.filter(
    (method) => method !== PaymentMethod.GoCardlessDirectDebit
  ),
}));

const paymentFlowData = computed(() => ({
  email: currentUser.value?.email || '',
  amount:
    formData.amount +
    (formData.payFee
      ? calcPaymentFee(
          { ...formData, period: 'one-time' },
          props.paymentContent.stripeCountry
        )
      : 0),
  period: 'one-time' as const,
}));

/**
 * Take the donation. Stripe takes it with the request, or once the member
 * has authenticated it
 */
async function startDonationFlow(
  payment: PaymentFlowParamsV2
): Promise<PaymentFlowResult | undefined> {
  try {
    const redirect = await client.contact.payment.create('me', {
      amount: formData.amount,
      payFee: formData.payFee,
      payment,
    });
    if (redirect) {
      return redirect;
    }
  } catch (err) {
    if (!(err instanceof PaymentRequiresActionError)) {
      throw err;
    }
    await handlePaymentNextAction(
      err.clientSecret,
      props.paymentContent.stripePublicKey
    );
  }

  addNotification({
    variant: 'success',
    title: t('homePage.oneTimeContributionSuccessMessage'),
  });
}

watch(
  oneTimeContent,
  (newContent) => {
    formData.paymentMethod = newContent.paymentMethods[0];
  },
  { immediate: true }
);
</script>
