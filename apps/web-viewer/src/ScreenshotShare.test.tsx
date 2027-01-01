import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  ScreenshotShareHint,
  ScreenshotShareSettings,
} from './ScreenshotShare';

const bridgeFixture = () => {
  const requests: Array<Record<string, unknown>> = [];
  let listener: ((event: { data: unknown }) => void) | undefined;
  let enabled = false;
  window.BeaconAndroid = {
    addEventListener: (_type, next) => {
      listener = next;
    },
    postMessage: (raw) => {
      const request = JSON.parse(raw) as Record<string, unknown>;
      requests.push(request);
      if (request.type === 'screenshotHints')
        enabled = request.enabled === true;
      listener?.({
        data: JSON.stringify({
          id: request.id,
          ok: true,
          data:
            request.type === 'hello'
              ? { screenshotHints: { supported: true, enabled } }
              : { supported: true, enabled },
        }),
      });
    },
  };
  return {
    requests,
    screenshot: () =>
      act(() =>
        listener?.({ data: JSON.stringify({ event: 'screenshot', data: {} }) }),
      ),
  };
};
afterEach(() => {
  cleanup();
  delete window.BeaconAndroid;
  vi.useRealTimers();
});

it('does not offer detection controls or prompts in an ordinary browser', () => {
  render(
    <>
      <ScreenshotShareHint />
      <ScreenshotShareSettings />
    </>,
  );
  expect(screen.queryByRole('switch')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Share link' })).toBeNull();
});

it('only enables suggestions when the user explicitly opts in on a supported app', async () => {
  const bridge = bridgeFixture();
  render(<ScreenshotShareSettings />);
  const toggle = await screen.findByRole('switch', {
    name: 'Screenshot sharing suggestions',
  });
  expect(toggle).not.toBeChecked();
  expect(bridge.requests.map((r) => r.type)).toEqual(['hello']);
  fireEvent.click(toggle);
  await vi.waitFor(() => expect(toggle).toBeChecked());
  expect(bridge.requests[1]).toMatchObject({
    type: 'screenshotHints',
    enabled: true,
  });
});

it('does not share on detection; waits for an explicit click and sends no image or URL', () => {
  const bridge = bridgeFixture();
  render(<ScreenshotShareHint />);
  bridge.screenshot();
  expect(bridge.requests).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Share link' }));
  expect(bridge.requests).toHaveLength(1);
  expect(bridge.requests[0]?.type).toBe('shareScreenshotContext');
  expect(typeof bridge.requests[0]?.id).toBe('string');
  expect(Object.keys(bridge.requests[0] ?? {}).sort()).toEqual(['id', 'type']);
});

it('expires without sharing and does not leave a prompt after dismissal', () => {
  vi.useFakeTimers();
  const bridge = bridgeFixture();
  render(<ScreenshotShareHint />);
  bridge.screenshot();
  fireEvent.click(
    screen.getByRole('button', { name: 'Dismiss share suggestion' }),
  );
  expect(screen.queryByRole('button', { name: 'Share link' })).toBeNull();
  bridge.screenshot();
  act(() => {
    vi.advanceTimersByTime(12_001);
  });
  expect(screen.queryByRole('button', { name: 'Share link' })).toBeNull();
  expect(bridge.requests).toHaveLength(0);
});
