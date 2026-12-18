<template>
  <AuthBox :title="joinContent.title">
    <template #header>
      <div
        class="content-message"
        v-html="sanitizeHtmlStandard(joinContent.subtitle)"
      />
    </template>

    <AppNotification
      variant="info"
      :title="notificationText"
      :icon="faHandSparkles"
      class="mb-4"
    />
    <p v-if="activeTaxRate !== null" class="-mt-2 mb-4 text-right text-xs">
      {{ t('join.tax.included', { taxRate: activeTaxRate }) }}
    </p>
    <p class="mb-3 text-xs font-semibold text-body-80">
      {{ t('joinPayment.note') }}
    </p>
    <p class="mb-6 text-xs font-semibold text-body-80">
      <i18n-t keypath="joinPayment.goBack">
        <template #back>
          <a class="cursor-pointer text-link underline" @click="$emit('back')">
            {{ t('joinPayment.goBackButton') }}
          </a>
        </template>
      </i18n-t>
    </p>

    <StripePaymentForm
      v-if="isStripePaymentMethod(data.paymentMethod)"
      :public-key="paymentContent.stripePublicKey"
      :payment-data="{
        ...data,
        amount: totalAmount,
        paymentMethod: data.paymentMethod,
      }"
      :return-url="returnUrl"
      :start-payment="startPayment"
      show-name-fields
      :show-vat-number="joinContent.showVatNumber"
      @submit="trackMatomoEvent('Join', 'Pay')"
    />
    <div
      v-if="paymentContent.noticeText"
      class="content-message mt-3 text-center text-xs"
      v-html="sanitizeHtmlStandard(paymentContent.noticeText)"
    />
  </AuthBox>
</template>
<script lang="ts" setup>
import {
  type ContentJoinData,
  type ContentPaymentData,
  ContributionPeriod,
  isStripePaymentMethod,
} from '@beabee/beabee-common';
import { AppNotification, sanitizeHtmlStandard } from '@beabee/vue';

import { faHandSparkles } from '@fortawesome/free-solid-svg-icons';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

import AuthBox from '#components/AuthBox.vue';
import StripePaymentForm from '#components/forms/StripePaymentForm.vue';
import env from '#env';
import { trackMatomoEvent } from '#lib/matomo';
import type { JoinFormData } from '#type/join-form-data';
import type { StripePayment } from '#type/stripe-payment';
import { calcJoinFormTotalAmount } from '#utils/payment';

const { n, t } = useI18n();

defineEmits<{ (e: 'back'): void }>();
const props = defineProps<{
  joinContent: ContentJoinData;
  paymentContent: ContentPaymentData;
  /** Starts the signup with the confirmation token of the member's details */
  startPayment: (payment: StripePayment) => Promise<void>;
}>();

// A payment that sends the member away is authenticated after their email
// address is confirmed, when they are logged in
const returnUrl = env.appUrl + '/profile';

const data = defineModel<JoinFormData>({ required: true });

const activeTaxRate = computed(() => {
  return data.value.period === 'one-time'
    ? props.paymentContent.taxRateOneTime
    : props.paymentContent.taxRateRecurring;
});

const totalAmount = computed(() =>
  calcJoinFormTotalAmount(data.value, props.paymentContent.stripeCountry)
);

const notificationText = computed(() => {
  switch (data.value.period) {
    case ContributionPeriod.Monthly:
    case ContributionPeriod.Annually:
      return t('joinPayment.willBeContributing', {
        contribution: t('join.contribution.' + data.value.period, {
          amount: n(totalAmount.value, 'currency'),
        }),
      });

    case 'one-time':
      return t('joinPayment.willBeDonating', {
        amount: n(totalAmount.value, 'currency'),
      });

    // Prevent vue/return-in-computed-property-warning
    default:
      return '';
  }
});
</script>
