import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPollingInterval } from '@/src/hooks/usePolling';

test('createPollingInterval starts and stops interval correctly', () => {
  const originalSetInterval = globalThis.setInterval;
  const originalClearInterval = globalThis.clearInterval;
  
  const intervalId = 789 as any;
  let started = false;
  let stopped = false;
  let pollFn: any = null;

  globalThis.setInterval = ((fn: any) => {
    started = true;
    pollFn = fn;
    return intervalId;
  }) as any;

  globalThis.clearInterval = ((id: any) => {
    if (id === intervalId) stopped = true;
  }) as any;

  let polled = false;
  const onPoll = () => { polled = true; };

  // Case 1: Enabled
  const cleanup = createPollingInterval({
    enabled: true,
    intervalMs: 20000,
    onPoll,
    isRefreshing: false
  });

  assert.ok(started, 'Interval should be started');
  assert.ok(pollFn, 'Poll function should be set');
  
  pollFn();
  assert.ok(polled, 'Poll function should call onPoll');

  cleanup();
  assert.ok(stopped, 'Interval should be cleared on cleanup');

  // Case 2: Disabled
  started = false;
  const cleanup2 = createPollingInterval({
    enabled: false,
    intervalMs: 20000,
    onPoll,
    isRefreshing: false
  });
  assert.ok(!started, 'Interval should NOT be started when disabled');
  cleanup2();

  // Case 3: Overlapping prevention (isRefreshing)
  polled = false;
  createPollingInterval({
    enabled: true,
    intervalMs: 20000,
    onPoll,
    isRefreshing: true
  });
  pollFn();
  assert.ok(!polled, 'Should NOT call onPoll if isRefreshing is true');

  // Restore
  globalThis.setInterval = originalSetInterval;
  globalThis.clearInterval = originalClearInterval;
});
