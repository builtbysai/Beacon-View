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
  fireEvent.click(screen.getByText('Scan or enter a camera code'));
  expect(scanner.decode).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Scan QR code'));
  await waitFor(() => expect(scanner.decode).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByText('Close scanner'));
  ready({ stop });
  await waitFor(() => expect(stop).toHaveBeenCalledOnce());
  expect(screen.queryByLabelText('Pairing QR code scanner')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});
