<route lang="yaml">
name: callouts
meta:
  pageTitle: menu.callouts
</route>

<template>
  <div class="nuxt-page">
    <h2 class="sr-only">{{ t('callouts.openCallouts') }}</h2>

    <LoadError
      v-if="failed"
      :retry="retry"
      keypath="callouts.loadOpenError"
      class="py-16 text-center"
    />

    <p
      v-else-if="activeCallouts?.items.length === 0"
      class="py-16 text-center text-muted"
    >
      {{ t('callouts.empty.active') }}
    </p>

    <div
      v-else-if="skeleton || activeCallouts"
      class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
    >
      <template v-if="skeleton">
        <UCard
          v-for="n in 4"
          :key="n"
          :ui="{ header: 'p-0 sm:p-0', body: 'flex flex-col gap-3 p-4' }"
        >
          <template #header>
            <USkeleton class="h-36 rounded-none" />
          </template>
          <USkeleton class="h-5 w-3/4" />
          <USkeleton class="h-4 w-1/2" />
          <USkeleton class="h-4 w-full" />
          <USkeleton class="h-4 w-2/3" />
        </UCard>
      </template>

      <CalloutCard
        v-for="callout in activeCallouts?.items"
        v-else
        :key="callout.slug"
        :callout="callout"
      />
    </div>

    <div class="mt-10">
      <CalloutArchivePanel
        :total-query="archiveTotal"
        :page-query="archiveCurrentPage"
        :page-size="archivePageSize"
      />
    </div>
  </div>
</template>

<script lang="ts">
import { type GetCalloutsQuery, ItemStatus } from '@beabee/beabee-common';

import { keepPreviousData, queryOptions } from '@tanstack/vue-query';
import type { LocationQuery } from 'vue-router';

import { routeQuery } from '#lib/route-queries';
import { openCalloutsQuery } from '#shared-queries/callouts';
import type { RouteQueries } from '#type';
import { client } from '#utils/api';

/** How many archived CrowdNewsrooms a page of the archive shows */
const archivePageSize = 10;

/** How many CrowdNewsrooms the archive holds */
const archivedTotalQuery = queryOptions({
  queryKey: ['callouts', 'archived', 'total'],
  queryFn: async () => {
    const archived = await client.callout.list({
      limit: 1,
      rules: {
        condition: 'AND',
        rules: [
          { field: 'status', operator: 'equal', value: [ItemStatus.Ended] },
          { field: 'hidden', operator: 'equal', value: [false] },
        ],
      },
    });
    return archived.total;
  },
});

/** The archive page, search and filter, from the URL */
const archiveParams = (query: LocationQuery) => ({
  page: Number(query.page) || 0,
  search: query.s?.toString() || '',
  answeredOnly: query.show === 'answered',
});

/**
 * A page of the archive. While the next page loads, the previous one stays.
 *
 * @param params The archive page, search and filter
 */
const archivedCalloutsQuery = ({
  page,
  search,
  answeredOnly,
}: ReturnType<typeof archiveParams>) => {
  const query: GetCalloutsQuery = {
    offset: page * archivePageSize,
    limit: archivePageSize,
    sort: 'expires',
    order: 'DESC',
    rules: {
      condition: 'AND',
      rules: [
        { field: 'title', operator: 'contains', value: [search] },
        { field: 'hidden', operator: 'equal', value: [false] },
        { field: 'status', operator: 'equal', value: [ItemStatus.Ended] },
        ...(answeredOnly
          ? [
              {
                field: 'answeredBy' as const,
                operator: 'equal' as const,
                value: ['me'],
              },
            ]
          : []),
      ],
    },
  };

  return queryOptions({
    queryKey: ['callouts', 'archived', { page, search, answeredOnly }],
    queryFn: () => client.callout.list(query, ['hasAnswered', 'responseCount']),
    placeholderData: keepPreviousData,
  });
};

export const routeQueries: RouteQueries = (to) => [
  routeQuery(openCalloutsQuery),
  routeQuery(archivedTotalQuery),
  routeQuery(archivedCalloutsQuery(archiveParams(to.query))),
];
</script>

<script lang="ts" setup>
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';

import CalloutArchivePanel from '#components/callout/CalloutArchivePanel.vue';
import CalloutCard from '#components/callout/CalloutCard.vue';
import LoadError from '#components/LoadError.vue';
import { useLazyQuery } from '#composables/useLazyQuery';
import { addBreadcrumb } from '#store/breadcrumb';
import { routeIcons, routeLabels } from '#utils/route-nav';

const { t } = useI18n();

addBreadcrumb(
  computed(() => [
    {
      label: t(routeLabels.callouts),
      to: '/crowdnewsroom',
      icon: routeIcons.callouts,
    },
  ])
);

const {
  data: activeCallouts,
  skeleton,
  failed,
  retry,
} = useLazyQuery(openCalloutsQuery);

const route = useRoute();
const archiveTotal = useLazyQuery(archivedTotalQuery);
const archiveCurrentPage = useLazyQuery(() =>
  archivedCalloutsQuery(archiveParams(route.query))
);
</script>
