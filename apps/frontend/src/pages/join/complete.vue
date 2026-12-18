<route lang="yaml">
name: joinComplete
meta:
  layout: Loading
  pageTitle: pageTitle.join
  noAuth: true
</route>

<template><div /></template>

<script lang="ts" setup>
import { onBeforeMount } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { client } from '#utils/api';
import { handleJoinError } from '#utils/api-error';

const route = useRoute();
const router = useRouter();

onBeforeMount(async () => {
  // Stripe returns with this status when the member's setup was not authorised
  if (route.query.redirect_status === 'failed') {
    router.replace('/join/payment-failed');
    return;
  }

  const paymentFlowId = (
    route.query.redirect_flow_id || route.query.setup_intent
  )?.toString();

  if (paymentFlowId) {
    try {
      await client.signup.complete({
        paymentFlowId,
        firstname: route.query.firstName?.toString(),
        lastname: route.query.lastName?.toString(),
        vatNumber: route.query.vatNumber?.toString(),
      });
      router.replace('/join/confirm-email');
    } catch (err) {
      handleJoinError(err, router);
    }
  } else {
    router.replace('/join/failed');
  }
});
</script>
