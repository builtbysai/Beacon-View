import {
  act,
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
  expiresAt: claim.expiresAt,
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

it('expires locally during a stalled poll and ignores the late request after reload', async () => {
  vi.useFakeTimers();
  try {
    sessionStorage.setItem(
      'beacon.pending.browser.v1',
      JSON.stringify({
        ...claim,
        installationId: 'saved',
        expiresAt: new Date(Date.now() + 1000).toISOString(),
      }),
    );
    let resolvePoll!: (value: typeof requested) => void;
    vi.mocked(request).mockReturnValueOnce(
      new Promise<typeof requested>((resolve) => {
        resolvePoll = resolve;
      }),
    );
    const onPending = vi.fn();
    render(
      <CameraClaim
        installationId={() => 'saved'}
        onPending={onPending}
        onPaired={vi.fn()}
      />,
    );
    expect(screen.getByText(claim.code)).toBeVisible();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1001);
    });
    expect(screen.queryByText(claim.code)).toBeNull();
    expect(screen.getByText(/Pairing ended/)).toBeVisible();
    await act(async () => {
      resolvePoll(requested);
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(screen.queryByText('Approve pairing')).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Cancel'));
    expect(onPending).toHaveBeenCalledWith(false);
    expect(sessionStorage.length).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('keeps capture blocked until a claim can be safely created with browser storage', async () => {
  const pending = vi.fn();
  const storage = vi
    .spyOn(Storage.prototype, 'setItem')
    .mockImplementation(() => {
      throw new Error('storage disabled');
    });
  try {
    render(
      <CameraClaim
        installationId={() => 'installation'}
        onPending={pending}
        onPaired={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText('Show pairing code'));
    await screen.findByRole('alert');
    expect(request).not.toHaveBeenCalled();
    expect(pending).toHaveBeenLastCalledWith(false);
  } finally {
    storage.mockRestore();
  }
});
it('withdraws the account request before closing pending confirmation', async () => {
  window.history.replaceState(
    {},
    '',
    '/camera-mode#beacon-claim-v1=' + claim.code,
  );
  vi.mocked(request)
    .mockResolvedValueOnce({ id: claim.id })
    .mockResolvedValueOnce(requested)
    .mockResolvedValueOnce(undefined);
  render(<AccountClaim />);
  fireEvent.change(screen.getByLabelText('Camera name'), {
    target: { value: 'Desk' },
  });
  fireEvent.click(screen.getByText('Request pairing'));
  await screen.findByText(requested.match);
  fireEvent.click(screen.getByText('Cancel request'));
  await screen.findByText('Scan or enter a camera code');
  expect(request).toHaveBeenLastCalledWith(
    '/api/browser-devices/claims',
    expect.objectContaining({
      body: JSON.stringify({ action: 'withdraw', id: claim.id }),
    }),
  );
});
