import { useEffect } from 'react';

interface UsePollingOptions {
  enabled: boolean;
  intervalMs: number;
  onPoll: () => void;
  isRefreshing: boolean;
}

/**
 * Logic for background polling.
 * Separated for easier testing without React environment.
 */
export function createPollingInterval({
  enabled,
  intervalMs,
  onPoll,
  isRefreshing,
}: UsePollingOptions) {
  if (!enabled) {
    return () => {};
  }

  const id = setInterval(() => {
    if (!isRefreshing) {
      onPoll();
    }
  }, intervalMs);

  return () => clearInterval(id);
}

/**
 * Hook to handle background polling with safety checks.
 */
export function usePolling(options: UsePollingOptions) {
  const { enabled, intervalMs, onPoll, isRefreshing } = options;

  useEffect(() => {
    return createPollingInterval({ enabled, intervalMs, onPoll, isRefreshing });
  }, [enabled, intervalMs, onPoll, isRefreshing]);
}
