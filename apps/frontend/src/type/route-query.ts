import type { QueryKey } from '@tanstack/vue-query';
import type { RouteLocationNormalized } from 'vue-router';

import type { LazyQuery } from './lazy-query';

/** A query a page starts on each visit, before the page shows */
export interface RouteQuery {
  queryKey: QueryKey;
  /** Whether the navigation waits for it when it has no data yet, rather
   * than for up to `LOADING.hold` */
  wait: boolean;
  /** Fetches it unless it's fresh. Never rejects; a failure is kept in the
   * query. */
  prefetch: () => Promise<void>;
}

/**
 * The queries a page starts on each visit, exported as `routeQueries`. The
 * page passes them to its components as props.
 */
export type RouteQueries = (to: RouteLocationNormalized) => RouteQuery[];

/**
 * A query for `defineRouteQueries`, from `queryOptions()`. `enabled: false`
 * leaves it out, `wait` is as for `routeQuery()`, and a `select` picks out the
 * part the page reads.
 */
export interface RouteQueryOptions {
  queryKey: QueryKey;
  enabled?: unknown;
  wait?: boolean;
}

/** What a page reads from one of its route queries, from `queryOptions()`:
 * its `select`'s result, or else what its query function returns */
type RouteQueryData<TOptions> = TOptions extends {
  select?: (data: never) => infer TData;
}
  ? TData
  : never;

/** A page's route queries, as `<script setup>` reads them */
export type RouteQueryReads<TQueries> = {
  [K in keyof TQueries]: LazyQuery<RouteQueryData<TQueries[K]>>;
};
