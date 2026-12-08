import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/src/services/apiClient';

export interface AsyncResourceState<T> {
  status: 'loading' | 'success' | 'error';
  data: T | null;
  error: string | null;
  isRefreshing: boolean;
  reload: () => void;
  softReload: () => void;
}

export function useAsyncResource<T>(
  fetcher: (signal: AbortSignal) => Promise<T>,
  deps: readonly unknown[],
): AsyncResourceState<T> {
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const softReloadRequestedRef = useRef(false);
  const hasDataRef = useRef(false);

  const reload = useCallback(() => {
    softReloadRequestedRef.current = false;
    setReloadToken((prev) => prev + 1);
  }, []);

  const softReload = useCallback(() => {
    softReloadRequestedRef.current = true;
    setReloadToken((prev) => prev + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const isSoft = softReloadRequestedRef.current && hasDataRef.current;
    softReloadRequestedRef.current = false;

    if (isSoft) {
      setIsRefreshing(true);
    } else {
      setStatus('loading');
      setError(null);
    }

    fetcher(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          hasDataRef.current = true;
          setData(result);
          setStatus('success');
          setError(null);
          setIsRefreshing(false);
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        if (err instanceof ApiError && err.code === 'REQUEST_ABORTED') {
          return;
        }
        const message =
          err instanceof Error ? err.message : 'An unexpected error occurred while loading data.';
        setIsRefreshing(false);
        if (!isSoft) {
          setError(message);
          setStatus('error');
        }
      });

    return () => {
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, reloadToken]);

  return { status, data, error, isRefreshing, reload, softReload };
}
