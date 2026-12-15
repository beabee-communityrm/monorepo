import type { ComputedRef, Ref } from 'vue';

/** A block's view of a route query, from `useLazyQuery` */
export interface LazyQuery<TData> {
  /** The loaded data, held back while a skeleton is still showing */
  data: ComputedRef<TData | undefined>;
  /** Whether to show a skeleton: whenever there's neither data nor an error */
  skeleton: Ref<boolean>;
  /** Whether the last finished load failed with no data to show */
  failed: Readonly<Ref<boolean>>;
  /** The last finished load's error, if it failed with no data to show */
  error: Readonly<Ref<Error | null>>;
  /** Loads the data again; rejects if it still fails */
  retry: () => Promise<void>;
  /** Loads the data again in the background. A failure keeps what's shown. */
  refresh: () => Promise<void>;
}
