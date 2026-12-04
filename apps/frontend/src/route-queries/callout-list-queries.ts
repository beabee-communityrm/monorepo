import { type GetCalloutsQuery, ItemStatus } from '@beabee/beabee-common';

import { keepPreviousData, queryOptions } from '@tanstack/vue-query';
import type { LocationQuery } from 'vue-router';

import { routeQuery } from '#lib/route-queries';
import { openCalloutsQuery } from '#shared-queries/callouts';
import type { RouteQueries, RouteQuery } from '#type';
import { client } from '#utils/api';

/** How many archived CrowdNewsrooms a page of the archive shows */
export const archivePageSize = 10;

/** How many CrowdNewsrooms the archive holds */
export const archivedTotalQuery = queryOptions({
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
export const archiveParams = (query: LocationQuery) => ({
  page: Number(query.page) || 0,
  search: query.s?.toString() || '',
  answeredOnly: query.show === 'answered',
});

/**
 * A page of the archive. While the next page loads, the previous one stays.
 *
 * @param params The archive page, search and filter
 */
export const archivedCalloutsQuery = ({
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

/**
 * The queries the CrowdNewsroom list page's blocks read. Each block reads its
 * own, so a slow block doesn't hold up the rest.
 */
export const calloutListQueries = {
  open: openCalloutsQuery,
  archivedTotal: archivedTotalQuery,
  archived: archivedCalloutsQuery,
};

/** Starts the queries in `calloutListQueries`. Leaving one out is a type
 * error. */
export const routeQueries: RouteQueries = (to) => {
  const starts: Record<
    keyof typeof calloutListQueries,
    RouteQuery | undefined
  > = {
    open: routeQuery(calloutListQueries.open),
    archivedTotal: routeQuery(calloutListQueries.archivedTotal),
    archived: routeQuery(calloutListQueries.archived(archiveParams(to.query))),
  };
  return Object.values(starts).filter((start) => start !== undefined);
};
