<!--
  # AccountNewsletterSubscriptions
  Member-only ("me") view of the newsletter groups they belong to, with the
  ability to unsubscribe from individual groups. Joining new groups isn't
  supported here (managed externally, e.g. Mailchimp).
-->
<template>
  <AppSectionCard
    icon="i-lucide-mail"
    :title="t('accountPage.newsletter.title')"
    :description="t('accountPage.newsletter.description')"
  >
    <template v-if="groups">
      <p v-if="!groups.length" class="text-muted">
        {{ t('accountPage.newsletter.noGroups') }}
      </p>
      <UAlert
        v-else
        icon="i-lucide-info"
        color="neutral"
        variant="subtle"
        :description="t('accountPage.newsletter.unsubscribeInfo')"
      />
      <div
        v-for="group in groups"
        :key="group.id"
        class="flex items-center justify-between gap-4"
      >
        <p class="font-medium">{{ group.label }}</p>
        <UButton
          variant="outline"
          color="neutral"
          size="xs"
          :loading="removingId === group.id"
          @click="() => handleUnsubscribe(group)"
        >
          {{ t('accountPage.newsletter.unsubscribeButton') }}
        </UButton>
      </div>
    </template>
    <LoadError v-else-if="failed" :retry="retry" />
    <AppFormSkeleton v-else :rows="2" />
  </AppSectionCard>
</template>

<script lang="ts" setup>
import type { BaseNewsletterGroupData } from '@beabee/beabee-common';
import { AppFormSkeleton, AppSectionCard } from '@beabee/vue';

import { ref } from 'vue';
import { useI18n } from 'vue-i18n';

import LoadError from '#components/LoadError.vue';
import { useApiSubmit } from '#composables/useApiSubmit';
import { queryClient } from '#lib/query';
import { newsletterGroupsQuery } from '#shared-queries/contact';
import type { LazyQuery } from '#type';
import { client } from '#utils/api';

/** Props for AccountNewsletterSubscriptions */
export interface AccountNewsletterSubscriptionsProps {
  /** The newsletter groups the member is subscribed to */
  query: LazyQuery<BaseNewsletterGroupData[]>;
}

const props = defineProps<AccountNewsletterSubscriptionsProps>();

const { t } = useI18n();

const removingId = ref<string | null>(null);
const { data: groups, failed, retry } = props.query;

async function handleUnsubscribe(group: BaseNewsletterGroupData) {
  removingId.value = group.id;
  const { submit } = useApiSubmit(
    async () => {
      await client.contact.newsletter.unsubscribe('me', group.id);
      // A fetch still running holds the list from before the unsubscribe
      await queryClient.cancelQueries({
        queryKey: newsletterGroupsQuery.queryKey,
        exact: true,
      });
      queryClient.setQueryData(newsletterGroupsQuery.queryKey, (groups) =>
        groups?.filter((g) => g.id !== group.id)
      );
    },
    {
      successMessage: () =>
        t('accountPage.newsletter.unsubscribedNotification', {
          group: group.label,
        }),
    }
  );
  await submit();
  removingId.value = null;
}
</script>
