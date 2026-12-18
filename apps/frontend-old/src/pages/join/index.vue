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
    v-if="!showTokenForm"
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
  type SignupV2Data,
  isStripePaymentMethod,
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
import type { StripePayment } from '#type/stripe-payment';
import { client } from '#utils/api';
import { extractErrorText, notifyRateLimited } from '#utils/api-error';
import { handlePaymentNextAction } from '#utils/payment';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();

// Whether the member is setting up a payment that becomes a confirmation
// token: there is nothing to start at the API before they have
const showTokenForm = ref(false);

function goBack() {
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

/**
 * The signup, with its contribution or one-time payment paid as `payment`
 * says. Without a payment the member signs up without contributing
 */
function getSignupData(payment?: PaymentFlowParamsV2): SignupV2Data {
  return {
    email: formData.email,
    origin: origin.value,
    ...(payment &&
      (formData.period === 'one-time'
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
                formData.period === ContributionPeriod.Monthly &&
                formData.payFee,
              payment,
            },
          })),
  };
}

async function submitStep1() {
  if (
    !formData.noContribution &&
    isStripePaymentMethod(formData.paymentMethod)
  ) {
    trackContinue();
    showTokenForm.value = true;
    return;
  }

  try {
    // GoCardless is the one method on offer that isn't Stripe's
    const data = await client.signup.start(
      getSignupData(
        formData.noContribution
          ? undefined
          : {
              method: PaymentMethod.GoCardlessDirectDebit,
              returnUrl: client.signup.completeUrl,
            }
      )
    );
    trackContinue();
    if (data?.redirectUrl) {
      (window.top || window).location.href = data.redirectUrl;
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
}: StripePayment) {
  try {
    await client.signup.start({
      ...getSignupData(payment),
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
