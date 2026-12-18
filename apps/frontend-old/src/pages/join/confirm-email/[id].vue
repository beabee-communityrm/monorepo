<route lang="yaml">
name: confirmEmailLoading
meta:
  layout: Loading
  noAuth: true
  pageTitle: pageTitle.confirmEmail
</route>
<template><div /></template>

<script lang="ts" setup>
import { addNotification } from '@beabee/vue/store/notifications';

import { onBeforeMount } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';

import { client } from '#utils/api';
import { extractErrorText, handleJoinError } from '#utils/api-error';
import { handlePaymentNextAction } from '#utils/payment';

import { generalContent, updateCurrentUser } from '../../../store';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();

/**
 * The account exists and is logged in at this point, only the first payment
 * still needs authenticating. Stripe expires the subscription if this never
 * completes, so a failed challenge just continues to the next page.
 */
async function authenticateFirstPayment(clientSecret: string) {
  try {
    const { stripePublicKey } = await client.content.get('payment');
    await handlePaymentNextAction(clientSecret, stripePublicKey);
  } catch (err) {
    addNotification({ variant: 'error', title: extractErrorText(err) });
  }
}

onBeforeMount(async () => {
  try {
    const { postConfirmUrl, paymentClientSecret, paymentError } =
      await client.signup.confirmEmail(route.params.id);
    if (paymentClientSecret) {
      await authenticateFirstPayment(paymentClientSecret);
    }
    // The account exists and is logged in, without the contribution
    if (paymentError) {
      addNotification({
        variant: 'error',
        title: t('form.errorMessages.api.payment-failed'),
      });
    }
    const nextUrl = postConfirmUrl ?? '/join/setup';
    // With OIDC login the member is logged in at the identity provider too,
    // inside a login that returns to the next URL
    if (generalContent.value.oidcEnabled) {
      window.location.href = client.auth.getLoginUrl(nextUrl, 'directLogin');
      return;
    }
    // Absolute URLs are on a trusted origin outside this app
    if (!nextUrl.startsWith('/')) {
      window.location.href = nextUrl;
      return;
    }
    // User has been logged in, update our current user to reflect this
    await updateCurrentUser();
    router.replace(nextUrl);
  } catch (err) {
    handleJoinError(err, router);
  }
});
</script>
