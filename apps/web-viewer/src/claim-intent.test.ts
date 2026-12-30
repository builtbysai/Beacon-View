import { afterEach, expect, it, vi } from 'vitest';
import { captureClaimLink, pendingScan, forgetScan } from './claim-intent';

afterEach(() => {
  window.history.replaceState({}, '', '/');
  sessionStorage.clear();
  vi.useRealTimers();
});
it('removes the code before sign-in, carries only the display code and clears it after use', () => {
  window.history.replaceState(
    {},
    '',
    '/camera-mode?setup=1#beacon-claim-v1=ABCDEF1234',
  );
  captureClaimLink();
  expect(location.hash).toBe('');
  expect(location.search).toBe('?setup=1');
  window.history.replaceState({}, '', '/');
  expect(pendingScan()).toBe('ABCDEF1234');
  forgetScan();
  expect(pendingScan()).toBe('');
});
it('drops malformed links and expired sign-in attempts', () => {
  vi.useFakeTimers();
  window.history.replaceState(
    {},
    '',
    '/camera-mode#beacon-claim-v1=ABCDEF1234',
  );
  captureClaimLink();
  vi.advanceTimersByTime(300000);
  expect(pendingScan()).toBe('');
  window.history.replaceState(
    {},
    '',
    '/camera-mode#beacon-claim-v1=ABCDEF1234-extra',
  );
  captureClaimLink();
  expect(location.hash).toBe('');
  expect(pendingScan()).toBe('');
});
