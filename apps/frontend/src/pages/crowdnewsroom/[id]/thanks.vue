<route lang="yaml">
name: calloutThanks
meta:
  pageTitle: menu.callouts
  noAuth: true
  embeddable: true
</route>
<template>
  <div class="nuxt-page mx-auto flex w-full max-w-[720px] flex-col gap-6">
    <div class="flex w-full justify-end">
      <CalloutLanguageSelect :callout="callout" />
    </div>

    <h1 v-if="!isEmbed" class="text-xl">{{ callout.title }}</h1>

    <CalloutThankYouBanner :callout="callout" :level="2" size="lg" />

    <CalloutResponseList
      v-if="responsesSkeleton || responsesFailed || responses?.length"
      :form-schema="callout.formSchema"
      :responses="latestResponse"
      hide-date
      :add-to="respondAction === 'add' ? respondTo : undefined"
      :edit-to="respondAction === 'edit' ? respondTo : undefined"
      :skeleton="responsesSkeleton"
      :failed="responsesFailed"
      :retry="retryResponses"
    />

    <UCard
      v-if="callout.status === ItemStatus.Open"
      class="bg-tint-primary ring-primary/20"
    >
      <div class="flex flex-wrap items-center justify-between gap-4">
        <p>{{ t('calloutThanksPage.sharePrompt') }}</p>
        <CalloutSharePopover
          :url="`${env.appUrl}/crowdnewsroom/${callout.slug}`"
          color="primary"
        />
      </div>
    </UCard>

    <div v-if="!isEmbed">
      <UButton
        variant="link"
        icon="i-lucide-arrow-left"
        :to="{ path: '/crowdnewsroom/' + callout.slug, query: route.query }"
      >
        {{ t('calloutThanksPage.backTo', { title: callout.title }) }}
      </UButton>
    </div>
  </div>
</template>
<script lang="ts">
export { calloutResponsesRouteQueries as routeQueries } from '#components/pages/callouts/use-callout';
</script>

<script lang="ts" setup>
import { type GetCalloutDataWith, ItemStatus } from '@beabee/beabee-common';
import { computed, toRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';

import CalloutLanguageSelect from '#components/callout/CalloutLanguageSelect.vue';
import CalloutResponseList from '#components/callout/CalloutResponseList.vue';
import CalloutSharePopover from '#components/callout/CalloutSharePopover.vue';
import CalloutThankYouBanner from '#components/callout/CalloutThankYouBanner.vue';
import { useCalloutResponse } from '#components/pages/callouts/use-callout';
import env from '#env';
import { addBreadcrumb } from '#store/breadcrumb';
import { currentUser, isEmbed } from '#store/index';
import { routeIcons, routeLabels } from '#utils/route-nav';

const props = defineProps<{
  callout: GetCalloutDataWith<'form' | 'variantNames'>;
}>();

const { t } = useI18n();
const route = useRoute();

addBreadcrumb(
  computed(() =>
    currentUser.value
      ? [
          {
            label: t(routeLabels.callouts),
            to: '/crowdnewsroom',
            icon: routeIcons.callouts,
          },
          {
            label: props.callout.title,
            to: '/crowdnewsroom/' + props.callout.slug,
          },
        ]
      : []
  )
);

const {
  responses,
  responsesFailed,
  responsesSkeleton,
  retryResponses,
  respondAction,
  respondTo,
} = useCalloutResponse(toRef(props, 'callout'));

/** Only the response just submitted, so the list shows it on its own */
const latestResponse = computed(
  () =>
    responses.value && {
      total: 1,
      count: 1,
      offset: 0,
      items: responses.value.slice(0, 1),
    }
);
</script>
