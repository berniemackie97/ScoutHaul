import { useCallback, useEffect, useReducer, useRef } from 'react';
import { useFocusEffect } from 'expo-router';
import {
  initialResourceState,
  resourceReducer,
  type ResourceState,
} from './resourceState';

export type ApiResource<T> = ResourceState<T> & {
  /** Reload with the data still on screen. What pull-to-refresh calls. */
  refresh: () => void;
  /** Reload from nothing — for a retry after a failure, where a spinner is the honest thing to show. */
  reload: () => void;
};

type CacheEntry = {
  data: unknown;
  fetchedAt: number;
};

const DEFAULT_STALE_TIME_MS = 30_000;
const MAX_CACHE_ENTRIES = 64;
const resourceCache = new Map<string, CacheEntry>();

function readCached<T>(key: string | undefined): { data: T; fetchedAt: number } | null {
  if (!key) return null;
  const entry = resourceCache.get(key);
  if (!entry) return null;
  return { data: entry.data as T, fetchedAt: entry.fetchedAt };
}

function writeCached(key: string | undefined, data: unknown) {
  if (!key) return;
  if (resourceCache.has(key)) {
    resourceCache.delete(key);
  } else if (resourceCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = resourceCache.keys().next().value;
    if (oldest !== undefined) resourceCache.delete(oldest);
  }
  resourceCache.set(key, { data, fetchedAt: Date.now() });
}

/** Drop all cached resources — call when switching workspaces or signing out. */
export function clearResourceCache() {
  resourceCache.clear();
}

/** Invalidate cached entries matching a prefix (e.g. 'inventory:'). */
export function invalidateResourceCache(prefix?: string) {
  if (!prefix) {
    resourceCache.clear();
    return;
  }
  for (const key of resourceCache.keys()) {
    if (key.startsWith(prefix)) resourceCache.delete(key);
  }
}

export type UseApiResourceOptions = {
  refetchOnFocus?: boolean;
  /** Optional module-level SWR cache key so tab switches show cached data immediately. */
  cacheKey?: string;
  /** Skip background focus-refetch when cached data is fresher than this (default 30s). */
  staleTimeMs?: number;
  /** When false, suspends automatic fetching until enabled becomes true. */
  enabled?: boolean;
};

/**
 * Fetches one thing from the API and keeps its state honest.
 *
 * Supports optional stale-while-revalidate caching via `cacheKey` + `staleTimeMs`, aborting
 * superseded requests and ignoring stale responses so tab switches neither flash empty nor race.
 *
 * `fetcher` must be stable — wrap it in useCallback, keyed on whatever it reads.
 */
export function useApiResource<T>(
  fetcher: (signal: AbortSignal) => Promise<T>,
  options: UseApiResourceOptions = {},
): ApiResource<T> {
  const {
    refetchOnFocus = true,
    cacheKey,
    staleTimeMs = DEFAULT_STALE_TIME_MS,
    enabled = true,
  } = options;

  const [state, dispatch] = useReducer(
    resourceReducer<T>,
    cacheKey,
    (key): ResourceState<T> => {
      const cached = readCached<T>(key);
      if (cached) {
        return {
          data: cached.data,
          error: null,
          isLoading: false,
          isRefreshing: false,
          failure: null,
        };
      }
      return initialResourceState<T>();
    },
  );

  // Every request gets a number. Only the newest one is allowed to write, so a slow answer that
  // arrives after a newer one is dropped instead of overwriting it.
  const latestRequest = useRef(0);
  const inFlight = useRef<AbortController | null>(null);
  const isMounted = useRef(true);
  const lastFetchedAt = useRef<number>(readCached<T>(cacheKey)?.fetchedAt ?? 0);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      inFlight.current?.abort();
    };
  }, []);

  const run = useCallback(
    async (mode: 'load' | 'refresh') => {
      if (!enabled) return;
      inFlight.current?.abort();
      const controller = new AbortController();
      inFlight.current = controller;

      const request = ++latestRequest.current;
      dispatch({ type: mode });

      try {
        const data = await fetcher(controller.signal);
        if (isMounted.current && request === latestRequest.current) {
          lastFetchedAt.current = Date.now();
          writeCached(cacheKey, data);
          dispatch({ type: 'resolved', data });
        }
      } catch (error) {
        // A request we cancelled ourselves is not a failure to report.
        if (controller.signal.aborted) return;
        if (isMounted.current && request === latestRequest.current) {
          dispatch({ type: 'rejected', error });
        }
      }
    },
    [fetcher, cacheKey, enabled],
  );

  const refresh = useCallback(() => void run('refresh'), [run]);
  const reload = useCallback(() => void run('load'), [run]);

  const hasLoaded = useRef(Boolean(readCached<T>(cacheKey)));
  useFocusEffect(
    useCallback(() => {
      if (!enabled) return;
      const now = Date.now();
      const cached = readCached<T>(cacheKey);
      const effectiveFetchedAt = cached?.fetchedAt ?? lastFetchedAt.current;
      const isFresh = effectiveFetchedAt > 0 && now - effectiveFetchedAt < staleTimeMs;

      if (!hasLoaded.current) {
        hasLoaded.current = true;
        void run('load');
        return;
      }
      if (refetchOnFocus && !isFresh) {
        void run('refresh');
      }
    }, [run, refetchOnFocus, enabled, cacheKey, staleTimeMs]),
  );

  return { ...state, refresh, reload };
}
