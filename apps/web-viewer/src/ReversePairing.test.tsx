import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { request } from './api';
import { CameraClaim, AccountClaim } from './ReversePairing';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  request: vi.fn(),
}));
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.resetAllMocks();
});
const claim = {
  id: 'test-id',
  proof: 'private-verifier',
  code: 'ABCDEF1234',
  expiresAt: new Date(Date.now() + 300000).toISOString(),
};
const requested = {
  state: 'requested',
  match: '1234ABCD',
  name: 'Desk',
  household: 'Test home',
};
it('requires a local click after showing the household and matching string', async () => {
  const paired = vi.fn();
  vi.mocked(request)
    .mockResolvedValueOnce(claim)
    .mockResolvedValueOnce(requested)
    .mockResolvedValueOnce({ deviceId: 'device' });
  render(
    <CameraClaim installationId={() => 'installation'} onPaired={paired} />,
  );
  fireEvent.click(screen.getByText('Show pairing code'));
  await screen.findByText('Test home');
  expect(screen.getByText('1234ABCD')).toBeTruthy();
  expect(paired).not.toHaveBeenCalled();
  expect(document.body.textContent).not.toContain(claim.proof);
  fireEvent.click(screen.getByText('Approve pairing'));
  await waitFor(() => expect(paired).toHaveBeenCalledWith('Desk'));
  expect(sessionStorage.length).toBe(0);
});
it('scrubs the scanned code and waits for an explicit account request', async () => {
  window.history.replaceState(
    {},
    '',
    '/camera-mode#beacon-claim-v1=' + claim.code,
  );
  vi.mocked(request)
    .mockResolvedValueOnce({ id: claim.id })
    .mockResolvedValueOnce(requested);
  render(<AccountClaim />);
  expect(window.location.hash).toBe('');
  expect(request).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Camera name'), {
    target: { value: 'Desk' },
  });
  fireEvent.click(screen.getByText('Request pairing'));
  await screen.findByText(requested.match);
  expect(request).toHaveBeenCalledTimes(2);
});
