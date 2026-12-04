<route lang="yaml">
name: join
meta:
  layout: Auth
  noAuth: true
  pageTitle: pageTitle.join
  embeddable: true
  noCnrMode: true
</route>
<template>
  <JoinFormStep1
    v-if="!stripeClientSecret"
    v-model="formData"
    :join-content="joinContent"
    :payment-content="paymentContent"
    @submit.prevent="submitStep1"
  />

  <JoinFormStep2
    v-else
    v-model="formData"
    :join-content="joinContent"
    :payment-content="paymentContent"
    :stripe-client-secret="stripeClientSecret"
    @back="stripeClientSecret = ''"
  />
</template>

<script lang="ts" setup>
import {
  type ContactOriginData,
  type ContentJoinData,
  type ContentPaymentData,
  ContributionPeriod,
  PaymentMethod,
  type SignupData,
} from '@beabee/beabee-common';
import { TooManyRequestsError } from '@beabee/client';

import { computed, onBeforeMount, reactive, ref } from 'vue';
import { type LocationQueryValue, useRoute, useRouter } from 'vue-router';

import JoinFormStep1 from '#components/pages/join/JoinFormStep1.vue';
import JoinFormStep2 from '#components/pages/join/JoinFormStep2.vue';
import { trackMatomoEvent } from '#lib/matomo';
import { generalContent, isEmbed } from '#store';
import type { JoinFormData } from '#type/join-form-data';
import { client } from '#utils/api';
import { notifyRateLimited } from '#utils/api-error';

const route = useRoute();
const router = useRouter();

const stripeClientSecret = ref('');

/** Payment method names for Matomo, in English on every instance */
const MATOMO_METHOD_NAMES: Record<PaymentMethod, string> = {
  [PaymentMethod.StripeCard]: 'card',
  [PaymentMethod.StripeSEPA]: 'SEPA',
  [PaymentMethod.StripeBACS]: 'BACS',
  [PaymentMethod.StripePayPal]: 'PayPal',
  [PaymentMethod.StripeIdeal]: 'iDEAL',
  [PaymentMethod.GoCardlessDirectDebit]: 'GoCardless',
};

function trackContinue() {
  if (generalContent.value.hideContribution) {
    trackMatomoEvent('Join', 'Continue');
  } else if (formData.noContribution) {
    trackMatomoEvent('Join', 'Continue', 'no contribution');
  } else {
    trackMatomoEvent('Join', 'Continue', formData.period, formData.amount);
    trackMatomoEvent(
      'Join',
      'Chosen method',
      MATOMO_METHOD_NAMES[formData.paymentMethod]
    );
  }
}

// Extract URL routes as strings from LocationQueryValue type provided by route.query
function getUrlRouteAsString(
  value: LocationQueryValue | LocationQueryValue[] | undefined
): string {
  return (Array.isArray(value) ? value[0] : value) || '';
}

// UTM parameters parsed form URL
const origin = computed<ContactOriginData>(() => ({
  source: getUrlRouteAsString(route.query.utm_source),
  medium: getUrlRouteAsString(route.query.utm_medium),
  campaign: getUrlRouteAsString(route.query.utm_campaign),
}));

const joinContent = ref<ContentJoinData>({
  initialAmount: 5,
  initialPeriod: ContributionPeriod.Monthly,
  minMonthlyAmount: 5,
  periods: [],
  showAbsorbFee: true,
  showNoContribution: false,
  subtitle: '',
  title: '',
  paymentMethods: [],
  stripePublicKey: '',
  stripeCountry: 'eu',
  showGoogleApplePay: false,
  showVatNumber: false,
});

const paymentContent = ref<ContentPaymentData>({
  stripePublicKey: '',
  stripeCountry: 'eu',
  taxRateRecurring: null,
  taxRateOneTime: null,
  noticeText: '',
  showOneTimeDonation: false,
});

const formData = reactive<JoinFormData>({
  email: '',
  amount: 5,
  period: ContributionPeriod.Monthly,
  payFee: true,
  prorate: false,
  paymentMethod: PaymentMethod.StripeCard,
  noContribution: false,
});

async function submitStep1() {
  try {
    const clientData: SignupData = {
      email: formData.email,
      origin: origin.value,
      ...(formData.noContribution
        ? {}
        : formData.period === 'one-time'
          ? {
              oneTimePayment: {
                amount: formData.amount,
                paymentMethod: formData.paymentMethod,
                payFee: formData.payFee,
                completeUrl: client.signup.completeUrl,
              },
            }
          : {
              contribution: {
                amount: formData.amount,
                period: formData.period,
                paymentMethod: formData.paymentMethod,
                payFee:
                  formData.period === ContributionPeriod.Monthly &&
                  formData.payFee,
                prorate: false,
                completeUrl: client.signup.completeUrl,
              },
            }),
    };

    const data = await client.signup.start(clientData);
    trackContinue();
    const topWindow = window.top || window;
    if (data?.redirectUrl) {
      topWindow.location.href = data.redirectUrl;
    } else if (data?.clientSecret) {
      stripeClientSecret.value = data.clientSecret;
    } else {
      if (isEmbed) {
        topWindow.location.href = '/join/confirm-email';
      } else {
        router.push({ path: '/join/confirm-email' });
      }
    }
  } catch (err) {
    if (err instanceof TooManyRequestsError) {
      notifyRateLimited(err);
      return;
    }
    throw err;
  }
}

onBeforeMount(async () => {
  stripeClientSecret.value = '';

  joinContent.value = await client.content.get('join');

  paymentContent.value = await client.content.get('payment');

  formData.amount =
    (route.query.amount && Number(route.query.amount)) ||
    joinContent.value.initialAmount;

  const period = route.query.period as ContributionPeriod | 'one-time';
  formData.period =
    period === 'one-time' || Object.values(ContributionPeriod).includes(period)
      ? period
      : joinContent.value.initialPeriod;

  formData.paymentMethod = joinContent.value.paymentMethods[0];

  if (!joinContent.value.showAbsorbFee) {
    formData.payFee = false;
  }

  if (generalContent.value.hideContribution) {
    formData.noContribution = true;
  }
});
</script>
