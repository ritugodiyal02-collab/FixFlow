import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '@/src/services/apiClient';

export interface AsyncResourceState<T> {
  status: 'loading' | 'success' | 'error';
  data: T | null;
  error: string | null;
  reload: () => void;
}

export function useAsyncResource<T>(
  fetcher: (signal: AbortSignal) => Promise<T>,
  deps: readonly unknown[],
): AsyncResourceState<T> {
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const reload = useCallback(() => {
    setReloadToken((prev) => prev + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setStatus('loading');
    setError(null);

    fetcher(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setData(result);
          setStatus('success');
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
        setError(message);
        setStatus('error');
      });

    return () => {
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, reloadToken]);

  return { status, data, error, reload };
}
