import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ShareSetupLink } from './ShareSetupLink';
import { PairingDialog } from './PairingDialog';

const url = 'https://beacon.example.test/pair?code=FIXTURE123';
const expiry = () => Date.now() + 600_000;
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('uses native sharing only after a click, passing the exact setup URL', async () => {
  const share = vi.fn().mockResolvedValue(undefined);
  const writeText = vi.fn();
  vi.stubGlobal('navigator', {
    ...navigator,
    share,
    canShare: () => true,
    clipboard: { writeText },
  });
  render(<ShareSetupLink url={url} expiresAt={expiry()} />);
  expect(share).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Share setup link' }));
  await screen.findByText('Share opened');
  expect(share).toHaveBeenCalledWith({ url });
  expect(writeText).not.toHaveBeenCalled();
});

it('does not copy after the user cancels native sharing', async () => {
  const share = vi.fn().mockRejectedValue(new DOMException('', 'AbortError'));
  const writeText = vi.fn();
  vi.stubGlobal('navigator', {
    ...navigator,
    share,
    clipboard: { writeText },
  });
  render(<ShareSetupLink url={url} expiresAt={expiry()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Share setup link' }));
  await screen.findByText('Sharing cancelled');
  expect(writeText).not.toHaveBeenCalled();
});

it('falls back to the clipboard when native sharing is unsupported or fails', async () => {
  const share = vi.fn().mockRejectedValue(new DOMException('', 'DataError'));
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', {
    ...navigator,
    share,
    canShare: () => false,
    clipboard: { writeText },
  });
  const view = render(<ShareSetupLink url={url} expiresAt={expiry()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Share setup link' }));
  await screen.findByText('Link copied');
  expect(share).not.toHaveBeenCalled();
  expect(writeText).toHaveBeenLastCalledWith(url);
  view.unmount();
  vi.stubGlobal('navigator', {
    ...navigator,
    share,
    canShare: () => true,
    clipboard: { writeText },
  });
  render(<ShareSetupLink url={url} expiresAt={expiry()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Share setup link' }));
  await screen.findByText('Link copied');
  expect(share).toHaveBeenCalledWith({ url });
  expect(writeText).toHaveBeenLastCalledWith(url);
});

it('offers a selectable manual link if sharing and clipboard are unavailable', async () => {
  vi.stubGlobal('navigator', {
    ...navigator,
    share: undefined,
    clipboard: undefined,
  });
  render(<ShareSetupLink url={url} expiresAt={expiry()} />);
  expect(screen.queryByLabelText('Setup link')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Share setup link' }));
  expect(await screen.findByLabelText('Setup link')).toHaveValue(url);
});

it('does not copy a stale link after an asynchronous share failure', async () => {
  let reject!: (error: Error) => void;
  const share = vi.fn().mockReturnValue(
    new Promise((_, fail) => {
      reject = fail;
    }),
  );
  const writeText = vi.fn();
  const expiresAt = expiry();
  vi.stubGlobal('navigator', {
    ...navigator,
    share,
    clipboard: { writeText },
  });
  const view = render(<ShareSetupLink url={url} expiresAt={expiresAt} />);
  fireEvent.click(screen.getByRole('button', { name: 'Share setup link' }));
  view.rerender(<ShareSetupLink url={url} expiresAt={expiresAt} disabled />);
  await act(async () => {
    reject(new Error('Share failed'));
    await Promise.resolve();
  });
  expect(writeText).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Setup link')).toBeNull();
  view.rerender(<ShareSetupLink url={url} expiresAt={Date.now() - 1} />);
  expect(
    screen.getByRole('button', { name: 'Share setup link' }),
  ).toBeDisabled();
});

it('the reconnect dialog shares only the one-time setup URL, not the browser camera link', async () => {
  const share = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { ...navigator, share });
  const props = {
    busy: false,
    code: 'FIXTURE123',
    error: '',
    state: 'waiting' as const,
    expiresAt: expiry(),
    onDismiss: vi.fn(),
    onRetry: vi.fn(),
  };
  const view = render(<PairingDialog {...props} reconnecting />);
  expect(
    screen.queryByRole('button', { name: 'Share browser camera link' }),
  ).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Share setup link' }));
  await screen.findByText('Share opened');
  expect(share).toHaveBeenLastCalledWith({
    url: window.location.origin + '/pair?code=FIXTURE123',
  });
  view.rerender(
    <PairingDialog {...props} expiresAt={Date.now() - 1} reconnecting />,
  );
  expect(screen.queryByRole('button', { name: 'Share setup link' })).toBeNull();
  expect(screen.getByText('This code expired.')).toBeVisible();
});

it('keeps ordinary pairing share primary and the browser link secondary until deliberately opened', async () => {
  const share = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { ...navigator, share });
  const expiresAt = expiry();
  const props = {
    busy: false,
    code: 'FIXTURE123',
    error: '',
    state: 'waiting' as const,
    expiresAt,
    onDismiss: vi.fn(),
    onRetry: vi.fn(),
  };
  const view = render(<PairingDialog {...props} />);
  expect(screen.getByRole('button', { name: 'Share setup link' })).toHaveClass(
    'primary',
  );
  expect(screen.getByRole('timer')).toHaveTextContent(
    /^Expires in [0-9]+:[0-9]{2}$/,
  );
  const toggle = screen.getByRole('button', {
    name: 'Use a browser camera instead',
  });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(
    screen.queryByRole('button', { name: 'Share browser camera link' }),
  ).toBeNull();
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const browser = screen.getByRole('button', {
    name: 'Share browser camera link',
  });
  expect(browser).toHaveClass('secondary');
  fireEvent.click(browser);
  await screen.findByText('Share opened');
  expect(share).toHaveBeenCalledWith({
    url: window.location.origin + '/camera-mode/setup?code=FIXTURE123',
  });
  fireEvent.click(toggle);
  expect(
    screen.queryByRole('button', { name: 'Share browser camera link' }),
  ).toBeNull();
  view.rerender(<PairingDialog {...props} expiresAt={Date.now() - 1} />);
  expect(screen.queryByRole('button', { name: 'Share setup link' })).toBeNull();
  expect(
    screen.queryByRole('button', {
      name: 'Use a browser camera instead',
    }),
  ).toBeNull();
  expect(screen.getByRole('button', { name: 'Get a new code' })).toBeVisible();
});
