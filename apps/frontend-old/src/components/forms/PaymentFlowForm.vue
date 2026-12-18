<template>
  <AppApiForm
    full-button
    :button-text="buttonText"
    @submit.prevent="handleSubmit"
  >
    <slot />
  </AppApiForm>

  <AppModal
    v-if="tokenMethod"
    open
    :title="title"
    class="w-full"
    @close="reset"
  >
    <p v-if="!stripeHasLoaded" class="p-4 text-center">
      <font-awesome-icon
        class="text-[50px] text-body-60"
        :icon="faCircleNotch"
        spin
      />
    </p>
    <StripePaymentFormV2
      :public-key="stripePublicKey"
      :payment-data="{ ...flowData, paymentMethod: tokenMethod }"
      :return-url="returnUrl"
      :start-payment="startTokenPayment"
      :setup-only="setupOnly"
      @loaded="stripeHasLoaded = true"
    />
  </AppModal>

  <AppModal
    v-if="paymentFlowId"
    open
    no-close
    :title="t('common.loading')"
    class="w-full"
  >
    <p class="p-4 text-center">
      <font-awesome-icon
        class="text-[50px] text-body-60"
        :icon="faCircleNotch"
        spin
      />
    </p>
  </AppModal>
</template>

<script setup lang="ts">
import {
  type CompletePaymentFlowV2Data,
  type PaymentFlowParamsV2GoCardless,
  type PaymentFlowParamsV2Stripe,
  type PaymentFlowResult,
  PaymentMethod,
  type StripePaymentMethod,
  isStripePaymentMethod,
} from '@beabee/beabee-common';
import { PaymentFailedError } from '@beabee/client';
import { AppModal, addNotification } from '@beabee/vue';

import { faCircleNotch } from '@fortawesome/free-solid-svg-icons';
import { computed, onBeforeMount, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';

import AppApiForm from '#components/forms/AppApiForm.vue';
import StripePaymentFormV2 from '#components/forms/StripePaymentFormV2.vue';
import env from '#env';
import type { PaymentFlowFormData } from '#type/payment-flow-form-data';
import type { StripePaymentV2 } from '#type/stripe-payment-v2';
import { extractErrorText } from '#utils/api-error';

const { t } = useI18n();

const route = useRoute();
const router = useRouter();

const props = defineProps<{
  /** A site-wide unique identifier for the form */
  id: string;
  /** The text to display on the form's submit button */
  buttonText: string;
  /** The title to display on the form's modal */
  title: string;
  /** The Stripe public key to use for payment processing */
  stripePublicKey: string;
  /** The payment data to use for the payment flow */
  flowData: PaymentFlowFormData;
  /**
   * The payment method the flow is paid with. A Stripe method has its
   * payment fields shown before anything is started
   */
  paymentMethod: PaymentMethod;
  /** Whether the flow only saves the payment method, with nothing to pay */
  setupOnly?: boolean;
  /**
   * A method which calls the API to start a payment flow. It resolves with
   * where the provider sends the member first, or with nothing once the flow
   * is carried out
   */
  startFlow: (
    payment: PaymentFlowParamsV2Stripe | PaymentFlowParamsV2GoCardless
  ) => Promise<PaymentFlowResult | undefined>;
  /**
   * A method which calls the API to complete a payment flow the provider
   * sent the member away for
   */
  completeFlow?: (paymentFlow: CompletePaymentFlowV2Data) => Promise<void>;
  /**
   * A method which calls the API for a submission that sets no payment up.
   * It takes the place of the payment flow
   */
  submitWithoutFlow?: () => Promise<void>;
}>();

/**
 * The Stripe method the member is entering the details of, to start the flow
 * with their confirmation token
 */
const tokenMethod = ref<StripePaymentMethod>();
/**
 * Show a spinner until the Stripe Elements form has loaded
 */
const stripeHasLoaded = ref(false);

/**
 * The URL to return to after completing the payment flow. The page will return
 * to the same URL, but with the unique form ID and payment provider details
 * attached
 */
const completeUrl = computed(() => {
  const path = router.resolve({ query: { ...route.query, formId: props.id } });
  return `${env.appUrl}${path.href}`;
});

/**
 * Where Stripe sends the member back to from a payment they authenticate
 * elsewhere. The flow is started by then, so the URL names no form to complete
 */
const returnUrl = computed(() => `${env.appUrl}${route.fullPath}`);

/**
 * The ID of the GoCardless redirect flow to complete the payment flow with.
 * Use the form ID to ensure that this is the correct instance of
 * PaymentFlowForm to use for completing the flow. This allows multiple
 * instances of PaymentFlowForm to exist on the same page.
 */
const paymentFlowId = computed(
  () =>
    route.query.formId === props.id && route.query.redirect_flow_id?.toString()
);

/**
 * Starts the payment flow and handles the response. A payment flow
 * can trigger one of:
 * - The payment fields of a Stripe method, whose confirmation token starts
 *   the flow
 * - An redirect to an off-site payment confirmation page (e.g. GoCardless)
 * - No further action
 */
async function handleSubmit() {
  if (props.submitWithoutFlow) {
    await props.submitWithoutFlow();
    return;
  }

  const method = props.paymentMethod;
  if (isStripePaymentMethod(method)) {
    tokenMethod.value = method;
  } else if (method === PaymentMethod.GoCardlessDirectDebit) {
    const data = await props.startFlow({
      method,
      returnUrl: completeUrl.value,
    });
    if (data?.redirectUrl) {
      window.location.href = data.redirectUrl;
    }
  }
}

/**
 * Starts the payment flow with the confirmation token of the member's
 * details. A failed payment is left to the payment form to show, any other
 * error ends the attempt
 */
async function startTokenPayment({
  method,
  token,
}: StripePaymentV2): Promise<void> {
  try {
    await props.startFlow({ method, token });
  } catch (err) {
    if (err instanceof PaymentFailedError) {
      throw err;
    }
    addNotification({ variant: 'error', title: extractErrorText(err) });
  }
  reset();
}

/**
 * Resets the form state
 */
function reset() {
  tokenMethod.value = undefined;
  stripeHasLoaded.value = false;
}

/**
 * Completes the payment flow when redirected back to the form.
 */
onBeforeMount(async () => {
  reset();

  if (paymentFlowId.value) {
    try {
      await props.completeFlow?.({ payment: { id: paymentFlowId.value } });
    } catch (err) {
      addNotification({
        variant: 'error',
        title: extractErrorText(err),
      });
    }

    router.replace({
      query: {
        ...route.query,
        formId: undefined,
        // GoCardless redirect flow param
        redirect_flow_id: undefined,
      },
    });
  }
});
</script>
