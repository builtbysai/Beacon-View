import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AccountClaim } from './ReversePairing';
const scanner = vi.hoisted(() => ({ decode: vi.fn() }));
vi.mock('@zxing/browser', () => ({
  BrowserQRCodeReader: class {
    decodeFromVideoDevice = scanner.decode;
  },
}));
afterEach(() => {
  cleanup();
  scanner.decode.mockReset();
  vi.unstubAllGlobals();
});
it('waits for Scan QR code and stops a late scanner after closing without requesting pairing', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  let ready!: (controls: { stop: () => void }) => void;
  const stop = vi.fn();
  scanner.decode.mockReturnValueOnce(
    new Promise<{ stop: () => void }>((resolve) => {
      ready = resolve;
    }),
  );
  render(<AccountClaim />);
  expect(screen.getByText('Enter camera code')).toBeVisible();
  expect(scanner.decode).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Scan QR code'));
  await waitFor(() => expect(scanner.decode).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByText('Enter code instead'));
  ready({ stop });
  await waitFor(() => expect(stop).toHaveBeenCalledOnce());
  expect(screen.queryByLabelText('Pairing QR code scanner')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it('offers manual entry without requesting access and clears abandoned input', () => {
  render(<AccountClaim />);
  fireEvent.click(screen.getByText('Enter camera code'));
  fireEvent.change(screen.getByLabelText('Camera code'), {
    target: { value: 'TESTCODE12' },
  });
  fireEvent.click(screen.getByText('Back to methods'));
  fireEvent.click(screen.getByText('Enter camera code'));
  expect(screen.getByLabelText('Camera code')).toHaveValue('');
  expect(scanner.decode).not.toHaveBeenCalled();
});
