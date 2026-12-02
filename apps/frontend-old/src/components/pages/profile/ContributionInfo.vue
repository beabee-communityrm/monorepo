<template>
  <div class="flex pt-3">
    <AppInfoList>
      <AppInfoListItem
        :name="t('contacts.data.joined')"
        :value="formatLocale(contact.joined, 'PPP')"
      />
      <AppInfoListItem
        :name="t('contacts.data.contribution')"
        :value="contributingText"
      />
    </AppInfoList>
  </div>
</template>

<script lang="ts" setup>
import {
  ContributionPeriod,
  type GetContactDataWith,
  type GetContactWith,
} from '@beabee/beabee-common';
import { AppInfoList, AppInfoListItem, formatLocale } from '@beabee/vue';

import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

const { t, n } = useI18n();

const props = defineProps<{
  contact: GetContactDataWith<GetContactWith.Contribution>;
}>();

const contributingText = computed(() => {
  const { amount, period } = props.contact.contribution;
  if (amount && period) {
    return (
      n(amount, 'currency') +
      ' ' +
      (period === ContributionPeriod.Monthly
        ? t('common.perMonth')
        : t('common.perYear'))
    );
  } else {
    return undefined;
  }
});
</script>
