import { afterEach, it, vi, expect } from 'vitest';
import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from '@testing-library/react';
import { request } from './api';
import { ShareClipDialog } from './ShareClipDialog';
vi.mock('./api', () => ({ request: vi.fn() }));
const api = vi.mocked(request);
const expiry = new Date(Date.now() + 3600000).toISOString();
function open() {
  render(
    <ShareClipDialog
      recordingId="sample"
      cameraName="Fixture"
      onClose={vi.fn()}
    />,
  );
}
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
it('fails closed on lookup failure and lets the owner cancel replacement without a write', async () => {
  api
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ active: { id: 'fixture', expiresAt: expiry } });
  open();
  fireEvent.click(await screen.findByText('Retry check'));
  fireEvent.click(await screen.findByText('Replace with a new link'));
  fireEvent.click(screen.getByText('Keep current link'));
  expect(screen.getByText('Revoke link')).toBeVisible();
  expect(api).toHaveBeenCalledTimes(2);
});
it('requires bounded whole hours and new consent and only opens the native sheet on a separate click', async () => {
  const share = vi
    .fn()
    .mockRejectedValue(new DOMException('cancel', 'AbortError'));
  vi.stubGlobal('navigator', { share });
  api
    .mockResolvedValueOnce({ active: null })
    .mockResolvedValueOnce({
      id: 'temporary',
      expiresAt: expiry,
      url: 'https://example.invalid/shared/synthetic',
    })
    .mockResolvedValueOnce(undefined);
  open();
  fireEvent.change(await screen.findByLabelText('Link expires after'), {
    target: { value: '0' },
  });
  const input = screen.getByRole('spinbutton');
  const make = screen.getByRole('button', { name: 'Create link' });
  fireEvent.click(screen.getByRole('checkbox'));
  for (const value of ['0', '73', '1.5', '']) {
    fireEvent.change(input, { target: { value } });
    expect(make).toBeDisabled();
  }
  fireEvent.change(input, { target: { value: '3' } });
  fireEvent.click(make);
  const send = await screen.findByRole('button', { name: 'Share via device' });
  expect(api).toHaveBeenCalledWith('/api/recordings/sample/share-links', {
    body: JSON.stringify({ expiresInHours: 3 }),
    method: 'POST',
  });
  expect(share).not.toHaveBeenCalled();
  fireEvent.click(send);
  expect(share).toHaveBeenCalledWith({
    url: 'https://example.invalid/shared/synthetic',
  });
  fireEvent.click(screen.getByText('Revoke link'));
  await waitFor(() => expect(screen.queryByLabelText('Share link')).toBeNull());
  expect(api).toHaveBeenLastCalledWith(
    '/api/recordings/share-links/temporary',
    { method: 'DELETE' },
  );
  expect(screen.getByText('Create link')).toBeDisabled();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('requires a verified lookup before offering creation or replacement', async () => {
  const invalid = [
    { active: { id: 'fixture', expiresAt: 'broken' } },
    { active: { id: 'fixture' } },
    { active: { id: 'fixture', expiresAt: new Date(0).toISOString() } },
    { active: { expiresAt: expiry } },
    {},
  ];
  for (const response of invalid) api.mockResolvedValueOnce(response);
  api.mockResolvedValueOnce({ active: null });
  open();
  for (let index = 0; index < invalid.length; index++) {
    expect(await screen.findByRole('alert')).toBeVisible();
    const retry = await screen.findByText('Retry check');
    expect(retry).toHaveFocus();
    expect(screen.queryByText('Create link')).toBeNull();
    expect(screen.queryByText('Replace with a new link')).toBeNull();
    fireEvent.click(retry);
  }
  expect(await screen.findByText('Create link')).toBeDisabled();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(api.mock.calls.every(([, options]) => !options)).toBe(true);
});

it('withholds an expired creation result and rechecks before fresh consent', async () => {
  api
    .mockResolvedValueOnce({ active: null })
    .mockResolvedValueOnce({
      id: 'fixture',
      url: 'https://example.invalid/synthetic',
      expiresAt: new Date(0).toISOString(),
    })
    .mockResolvedValueOnce({ active: null });
  open();
  fireEvent.click(await screen.findByRole('checkbox'));
  fireEvent.click(screen.getByText('Create link'));
  const retry = await screen.findByText('Retry check');
  expect(screen.queryByLabelText('Share link')).toBeNull();
  fireEvent.click(retry);
  expect(await screen.findByText('Create link')).toBeDisabled();
});

it('does not repeat an uncertain creation or revoke without a fresh read', async () => {
  api
    .mockResolvedValueOnce({ active: null })
    .mockRejectedValueOnce(new Error('lost create response'))
    .mockResolvedValueOnce({ active: { id: 'fixture', expiresAt: expiry } })
    .mockRejectedValueOnce(new Error('lost revoke response'))
    .mockResolvedValueOnce({ active: null });
  open();
  fireEvent.click(await screen.findByRole('checkbox'));
  fireEvent.click(screen.getByText('Create link'));
  fireEvent.click(await screen.findByText('Retry check'));
  expect(await screen.findByText('Revoke link')).toBeVisible();
  expect(screen.queryByLabelText('Share link')).toBeNull();
  fireEvent.click(screen.getByText('Revoke link'));
  fireEvent.click(await screen.findByText('Retry check'));
  expect(await screen.findByText('Create link')).toBeDisabled();
  expect(api.mock.calls.map(([, options]) => options?.method ?? 'GET')).toEqual(
    ['GET', 'POST', 'GET', 'DELETE', 'GET'],
  );
});
