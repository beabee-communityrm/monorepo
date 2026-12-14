import type { QueryKey, UseQueryOptions } from '@tanstack/vue-query';
import { computed } from 'vue';
import { type RouteLocationNormalized, useRoute } from 'vue-router';

import { useLazyQuery } from '#composables/useLazyQuery';
import { routeQuery } from '#lib/route-queries';
import type { RouteQueries, RouteQueryOptions, RouteQueryReads } from '#type';

/**
 * A page's route queries, listed once for both the router and the page
 *
 * @param queries The page's queries by name, for a route. The router gets the
 *   route it's going to, and the page the current one.
 * @returns `routeQueries`, for the page to export, and `useRouteQueries`, which
 *   gives `<script setup>` a `LazyQuery` per name that follows the route
 */
export function defineRouteQueries<
  TQueries extends Record<string, RouteQueryOptions>,
>(
  queries: (route: RouteLocationNormalized) => TQueries
): {
  routeQueries: RouteQueries;
  useRouteQueries: () => RouteQueryReads<TQueries>;
} {
  return {
    routeQueries: (to) =>
      Object.values(queries(to))
        .filter((options) => options.enabled !== false)
        .map((options) => routeQuery(options, { wait: options.wait })),

    useRouteQueries: () => {
      const route = useRoute();
      const current = computed(() => queries(route));
      const reads = Object.keys(current.value).map((name) => [
        name,
        // Each query's types are checked where the page writes it, and
        // RouteQueryReads gives the page its data type. The loop only passes
        // it on.
        useLazyQuery(
          () => current.value[name] as UseQueryOptions & { queryKey: QueryKey }
        ),
      ]);
      return Object.fromEntries(reads);
    },
  };
}
