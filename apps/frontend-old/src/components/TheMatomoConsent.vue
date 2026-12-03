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
    class="fixed inset-x-4 bottom-4 z-50 rounded-md bg-white p-6 shadow-auth-box sm:left-auto sm:max-w-md"
  >
    <p class="text-sm">
      {{ t('matomoConsent.text') }}
      <a
        v-if="generalContent.privacyLink"
        :href="generalContent.privacyLink"
        class="text-link underline hover:text-main"
        >{{ t('footer.privacyPolicy') }}</a
      >
    </p>
    <div class="mt-4 flex justify-end gap-2">
      <AppButton variant="primary" @click="declineMatomoConsent">
        {{ t('matomoConsent.decline') }}
      </AppButton>
      <AppButton variant="primary" @click="giveMatomoConsent">
        {{ t('matomoConsent.accept') }}
      </AppButton>
    </div>
  </aside>
</template>

<script lang="ts" setup>
import { AppButton } from '@beabee/vue';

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
