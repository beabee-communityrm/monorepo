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
  // Only GoCardless sends the member back here, with the flow to complete
  const redirectFlowId = route.query.redirect_flow_id?.toString();
  if (!redirectFlowId) {
    router.replace('/join/failed');
    return;
  }

  try {
    await client.signup.complete({ payment: { id: redirectFlowId } });
    router.replace('/join/confirm-email');
  } catch (err) {
    handleJoinError(err, router);
  }
});
</script>
