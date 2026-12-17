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
    v-if="!stripeClientSecret && !showTokenForm"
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
    :start-payment="startTokenSignup"
    @back="goBack"
  />
</template>

<script lang="ts" setup>
import {
  type ContactOriginData,
  type ContentJoinData,
  type ContentPaymentData,
  ContributionPeriod,
  type PaymentFlowParamsV2,
  PaymentMethod,
  type SignupData,
  type SignupV2Data,
} from '@beabee/beabee-common';
import {
  PaymentRequiresActionError,
  TooManyRequestsError,
} from '@beabee/client';
import { addNotification } from '@beabee/vue/store/notifications';

import { computed, onBeforeMount, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { type LocationQueryValue, useRoute, useRouter } from 'vue-router';

import JoinFormStep1 from '#components/pages/join/JoinFormStep1.vue';
import JoinFormStep2 from '#components/pages/join/JoinFormStep2.vue';
import { trackMatomoEvent } from '#lib/matomo';
import { generalContent, isEmbed } from '#store';
import type { JoinFormData } from '#type/join-form-data';
import type { StripePaymentV2 } from '#type/stripe-payment-v2';
import { client } from '#utils/api';
import { extractErrorText, notifyRateLimited } from '#utils/api-error';
import { handlePaymentNextAction, isStripeTokenMethod } from '#utils/payment';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();

const stripeClientSecret = ref('');
// Whether the member is setting up a payment that becomes a confirmation
// token: there is nothing to start at the API before they have
const showTokenForm = ref(false);

function goBack() {
  stripeClientSecret.value = '';
  showTokenForm.value = false;
}

function trackContinue() {
  if (generalContent.value.hideContribution) {
    trackMatomoEvent('Join', 'Continue');
  } else if (formData.noContribution) {
    trackMatomoEvent('Join', 'Continue', 'no contribution');
  } else {
    trackMatomoEvent('Join', 'Continue', formData.period, formData.amount);
    trackMatomoEvent('Join', 'Chosen method', formData.paymentMethod);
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

function goToConfirmEmailPage() {
  if (isEmbed) {
    (window.top || window).location.href = '/join/confirm-email';
  } else {
    router.push({ path: '/join/confirm-email' });
  }
}

/** The signup with its contribution or one-time payment paid as `payment` says */
function getSignupV2Data(payment: PaymentFlowParamsV2): SignupV2Data {
  return {
    email: formData.email,
    origin: origin.value,
    ...(formData.period === 'one-time'
      ? {
          oneTimePayment: {
            amount: formData.amount,
            payFee: formData.payFee,
            payment,
          },
        }
      : {
          contribution: {
            amount: formData.amount,
            period: formData.period,
            payFee:
              formData.period === ContributionPeriod.Monthly && formData.payFee,
            payment,
          },
        }),
  };
}

/** The signup as the payment flow without a payment object takes it */
function getSignupData(): SignupData {
  return {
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
}

async function submitStep1() {
  if (!formData.noContribution && isStripeTokenMethod(formData.paymentMethod)) {
    trackContinue();
    showTokenForm.value = true;
    return;
  }

  try {
    const data = await client.signup.start(
      !formData.noContribution &&
        formData.paymentMethod === PaymentMethod.GoCardlessDirectDebit
        ? getSignupV2Data({
            method: formData.paymentMethod,
            returnUrl: client.signup.completeUrl,
          })
        : getSignupData()
    );
    trackContinue();
    if (data?.redirectUrl) {
      (window.top || window).location.href = data.redirectUrl;
    } else if (data?.clientSecret) {
      stripeClientSecret.value = data.clientSecret;
    } else {
      goToConfirmEmailPage();
    }
  } catch (err) {
    if (err instanceof TooManyRequestsError) {
      notifyRateLimited(err);
      return;
    }
    throw err;
  }
}

/**
 * Start the signup with the confirmation token of the member's payment
 * details. A failed payment is left to the payment form to show
 */
async function startTokenSignup({
  firstName,
  lastName,
  ...payment
}: StripePaymentV2) {
  try {
    await client.signup.start({
      ...getSignupV2Data(payment),
      ...(firstName && { firstname: firstName }),
      ...(lastName && { lastname: lastName }),
    });
  } catch (err) {
    if (err instanceof TooManyRequestsError) {
      notifyRateLimited(err);
      return;
    }
    if (!(err instanceof PaymentRequiresActionError)) {
      throw err;
    }
    // A one-time payment is taken at once and its bank asks for the member
    try {
      await handlePaymentNextAction(
        err.clientSecret,
        paymentContent.value.stripePublicKey
      );
    } catch (actionError) {
      addNotification({
        variant: 'error',
        title: extractErrorText(actionError, {
          unknown: t('form.errorMessages.api.payment-failed'),
        }),
      });
      return;
    }
  }
  goToConfirmEmailPage();
}

onBeforeMount(async () => {
  goBack();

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
