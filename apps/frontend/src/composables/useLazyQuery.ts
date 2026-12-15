import {
  type QueryKey,
  type UseQueryOptions,
  useQuery,
} from '@tanstack/vue-query';
import {
  type MaybeRefOrGetter,
  computed,
  shallowRef,
  toValue,
  watch,
} from 'vue';

import { useDelayedSkeleton } from '#composables/useDelayedSkeleton';
import { queryClient } from '#lib/query';
import { getPageLoadStart } from '#lib/route-queries';
import type { LazyQuery } from '#type/lazy-query';

/**
 * A block's view of a route query, for a block that loads on its own. What
 * the last load gave, data or an error, stays up while a new load runs, and
 * data stays up if the new load fails. Without either, a skeleton shows until
 * the load finishes. A retry rejects if it fails again.
 *
 * @param options The query, from `queryOptions()`, or a getter for one whose
 *   key changes. A `select` picks out the part the block reads.
 */
export function useLazyQuery<
  TQueryFnData,
  TQueryKey extends QueryKey,
  TData = TQueryFnData,
>(
  options: MaybeRefOrGetter<
    UseQueryOptions<TQueryFnData, Error, TData, TQueryFnData, TQueryKey> & {
      queryKey: TQueryKey;
    }
  >
): LazyQuery<TData> {
  // A route query the page started counts from when the page's loads did.
  // One the block starts itself counts from now.
  const startedAt =
    queryClient.isFetching({
      queryKey: toValue(options).queryKey,
      exact: true,
    }) > 0
      ? getPageLoadStart()
      : performance.now();
  const query = useQuery(options);

  // A query with no data goes back to pending when it loads again, so this
  // keeps the error up until it's done. A failed refresh keeps the data up.
  const shownError = (queryError: Error | null) =>
    query.data.value === undefined ? queryError : null;
  const error = shallowRef(shownError(query.error.value));
  watch([query.status, query.error], ([status, queryError]) => {
    if (status !== 'pending') error.value = shownError(queryError);
  });
  const failed = computed(() => error.value !== null);

  const skeleton = useDelayedSkeleton(
    computed(() => query.data.value === undefined && !failed.value),
    startedAt
  );

  const data = computed(() =>
    skeleton.value || failed.value ? undefined : query.data.value
  );

  async function retry() {
    const result = await query.refetch();
    if (result.isError) throw result.error;
  }

  async function refresh() {
    await query.refetch();
  }

  return {
    data,
    skeleton,
    failed,
    error: computed(() => error.value),
    retry,
    refresh,
  };
}
