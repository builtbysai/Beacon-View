import { afterEach, expect, it, vi } from 'vitest';
import {
  browserCodeFromScan,
  captureClaimLink,
  pendingScan,
  forgetScan,
} from './claim-intent';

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

it('only accepts an exact browser QR on this origin and never follows it', () => {
  const path = '/camera-mode#beacon-claim-v1=ABCDEF1234';
  const original = location.href;
  expect(browserCodeFromScan(location.origin + path)).toBe('ABCDEF1234');
  for (const other of [
    'https://example.invalid' + path,
    location.origin + '/pair?code=ABCDEF1234',
    location.origin + path + '&extra=1',
    location.origin + '/camera-mode?code=123' + path.slice(12),
    'ABCDEF1234',
  ])
    expect(browserCodeFromScan(other)).toBeNull();
  expect(location.href).toBe(original);
});
