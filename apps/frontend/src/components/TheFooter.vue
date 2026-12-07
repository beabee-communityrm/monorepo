<template>
  <UFooter
    :ui="{
      root: 'border-t border-default bg-default',
      left: 'text-sm',
      right: 'text-sm gap-x-6',
    }"
  >
    <template #left>
      <AppLogo class="size-5 shrink-0 rounded-xs" />
      <span class="text-muted">
        <a
          :href="generalContent.siteUrl"
          class="font-semibold text-highlighted"
          >{{ generalContent.organisationName }}</a
        >
        · {{ t('footer.contactUs') }}
        <a
          :href="'mailto:' + generalContent.supportEmail"
          class="text-primary"
          >{{ generalContent.supportEmail }}</a
        >
      </span>
    </template>

    <template #right>
      <a
        v-if="generalContent.privacyLink"
        :href="generalContent.privacyLink"
        class="text-center text-muted hover:text-default"
        >{{ t('footer.privacyPolicy') }}</a
      >
      <button
        v-if="matomoEnabled"
        type="button"
        class="text-center text-muted hover:text-default"
        @click="openMatomoConsent"
      >
        {{ t('matomoConsent.settings') }}
      </button>
      <a
        v-if="generalContent.termsLink"
        :href="generalContent.termsLink"
        class="text-center text-muted hover:text-default"
        >{{ t('footer.terms') }}</a
      >
      <a
        v-if="generalContent.impressumLink"
        :href="generalContent.impressumLink"
        class="text-center text-muted hover:text-default"
        >{{ t('footer.impressum') }}</a
      >
      <a
        v-for="item in generalContent.footerLinks"
        :key="item.url"
        :href="item.url"
        class="text-center text-muted hover:text-default"
        >{{ item.text }}</a
      >
      <a
        href="https://beabee.io"
        class="flex items-center gap-1 text-center font-bold text-highlighted"
      >
        beabee
        <UIcon name="i-lucide-external-link" class="size-3" />
      </a>
      <a
        v-if="canAdmin"
        href="https://beabee.io/#Newsletter"
        class="text-center text-primary"
      >
        {{ t('footer.joinCommunity') }}
      </a>
      <span v-else class="text-center text-muted">{{
        t('footer.poweredBy')
      }}</span>
    </template>
  </UFooter>
</template>

<script lang="ts" setup>
import { useI18n } from 'vue-i18n';

import { matomoEnabled, openMatomoConsent } from '../lib/matomo';
import AppLogo from './AppLogo.vue';
import { canAdmin, generalContent } from '../store';

const { t } = useI18n();
</script>
