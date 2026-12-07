<template>
  <UApp>
    <RouteProgress />

    <TheMatomoConsent />

    <LayoutApp />

    <AppNotificationContainer
      :class="!isEmbed && 'fixed bottom-16 left-16 z-50 w-96'"
    />
  </UApp>
</template>

<script lang="ts" setup>
import { AppNotificationContainer } from '@beabee/vue';

import RouteProgress from './components/RouteProgress.vue';
import TheMatomoConsent from './components/TheMatomoConsent.vue';
import LayoutApp from './layouts/layout-App.vue';
import { isEmbed } from './store';
</script>
