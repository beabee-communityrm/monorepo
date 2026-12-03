<!--
  # TheMatomoConsent
  Asks visitors whether Matomo may use cookies and the User ID, on instances
  with Matomo set up, until they answer. Tracking stays cookieless until then.
-->
<template>
  <aside
    v-if="matomoEnabled && generalContentLoaded && matomoConsentOpen"
    ref="banner"
    tabindex="-1"
    :aria-label="t('matomoConsent.label')"
    class="fixed inset-x-4 bottom-4 z-50 sm:left-auto sm:max-w-md"
  >
    <UCard>
      <p class="text-sm">
        {{ t('matomoConsent.text') }}
        <a
          v-if="generalContent.privacyLink"
          :href="generalContent.privacyLink"
          class="text-primary underline"
          >{{ t('footer.privacyPolicy') }}</a
        >
      </p>
      <div class="mt-4 flex justify-end gap-2">
        <UButton @click="declineMatomoConsent">
          {{ t('matomoConsent.decline') }}
        </UButton>
        <UButton @click="giveMatomoConsent">
          {{ t('matomoConsent.accept') }}
        </UButton>
      </div>
    </UCard>
  </aside>
</template>

<script lang="ts" setup>
import { nextTick, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import {
  declineMatomoConsent,
  giveMatomoConsent,
  matomoConsentOpen,
  matomoEnabled,
} from '../lib/matomo';
import { generalContent } from '../store';
import { generalContentLoaded } from '../store/generalContent';

const { t } = useI18n();

const banner = useTemplateRef('banner');
let previouslyFocusedElement: HTMLElement | null = null;

watch(matomoConsentOpen, async (open) => {
  if (open) {
    previouslyFocusedElement =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    await nextTick();
    banner.value?.focus();
  } else if (previouslyFocusedElement?.isConnected) {
    previouslyFocusedElement.focus();
    previouslyFocusedElement = null;
  }
});
</script>
