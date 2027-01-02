import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { request } from './api';
import { GoogleDriveSettings } from './GoogleDriveSettings';

vi.mock('./api', () => ({ request: vi.fn() }));

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.resetAllMocks();
});

describe('GoogleDriveSettings', () => {
  it('offers a least-scope connection when the server enables Drive', async () => {
    vi.mocked(request).mockResolvedValue({
      connected: false,
      configured: true,
      recordingsConnected: false,
      providerEmail: null,
      updatedAt: null,
    });

    render(<GoogleDriveSettings />);

    expect(
      await screen.findByRole('link', { name: 'Connect' }),
    ).toHaveAttribute('href', '/api/drive/connect?purpose=recordings');
    expect(screen.getByText('Not connected')).toBeVisible();
  });

  it('does not offer a dead OAuth link when Drive is unconfigured', async () => {
    vi.mocked(request).mockResolvedValue({
      connected: false,
      configured: false,
      recordingsConnected: false,
      providerEmail: null,
      updatedAt: null,
    });

    render(<GoogleDriveSettings />);

    expect(await screen.findByText('Unavailable')).toBeVisible();
    expect(
      screen.queryByRole('link', { name: 'Retry' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/not configured on this Beacon server/),
    ).toBeVisible();
  });

  it('retries a failed Drive status request', async () => {
    vi.mocked(request)
      .mockRejectedValueOnce(new Error('Temporarily unavailable'))
      .mockResolvedValueOnce({
        connected: false,
        configured: true,
        recordingsConnected: false,
        providerEmail: null,
        updatedAt: null,
      });

    render(<GoogleDriveSettings />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Temporarily unavailable',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('link', { name: 'Connect' })).toBeVisible();
  });

  it('surfaces an OAuth callback result and cleans it from the URL', async () => {
    window.history.replaceState(
      {},
      '',
      '/settings?section=storage&drive=failed',
    );
    vi.mocked(request).mockResolvedValue({
      connected: false,
      configured: true,
      recordingsConnected: false,
      providerEmail: null,
      updatedAt: null,
    });

    render(<GoogleDriveSettings />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Google Drive couldn’t be connected',
    );
    expect(window.location.search).toBe('?section=storage');
  });

  it('offers to upgrade an appdata-only connection to cloud recording', async () => {
    vi.mocked(request).mockResolvedValue({
      connected: true,
      configured: true,
      recordingsConnected: false,
      providerEmail: 'drive@example.com',
      updatedAt: '2026-09-14T12:00:00.000Z',
    });

    render(<GoogleDriveSettings />);

    expect(
      await screen.findByRole('link', { name: 'Grant access' }),
    ).toHaveAttribute('href', '/api/drive/connect?purpose=recordings');
    expect(screen.getByText(/Clip upload permission missing/)).toBeVisible();
  });

  const linked = {
    connected: true,
    configured: true,
    expired: false,
    recordingsConnected: true,
    providerEmail: 'drive@example.com',
    updatedAt: '2026-09-14T12:00:00.000Z',
  };

  it('checks a callback before showing any connection and retries only the read', async () => {
    window.history.replaceState(
      { page: 3 },
      '',
      '/settings?section=storage&drive=connected#clips',
    );
    vi.mocked(request)
      .mockResolvedValueOnce({ ...linked, connected: 'false' })
      .mockResolvedValueOnce({
        ...linked,
        connected: false,
        expired: true,
        recordingsConnected: false,
        providerEmail: null,
        updatedAt: null,
      });
    render(<GoogleDriveSettings />);
    expect(screen.getByRole('status')).toHaveTextContent(/Checking/);
    expect(await screen.findByRole('alert')).toHaveTextContent(/unknown/i);
    expect(window.location.search + window.location.hash).toBe(
      '?section=storage#clips',
    );
    expect(window.history.state).toEqual({ page: 3 });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(
      await screen.findByRole('link', { name: 'Reconnect' }),
    ).toBeVisible();
    expect(screen.queryByText(/Google Drive connected/i)).toBeNull();
    expect(
      vi
        .mocked(request)
        .mock.calls.every(([path]) => path === '/api/drive/status'),
    ).toBe(true);
  });

  it('rechecks permission after Verify and reconciles a lost Disconnect response', async () => {
    vi.mocked(request)
      .mockResolvedValueOnce(linked)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ ...linked, recordingsConnected: false })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({
        ...linked,
        connected: false,
        recordingsConnected: false,
        providerEmail: null,
        updatedAt: null,
      });
    render(<GoogleDriveSettings />);
    fireEvent.click(await screen.findByRole('button', { name: 'Verify' }));
    expect(
      await screen.findByRole('link', { name: 'Grant access' }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByText('Not connected')).toBeVisible();
    expect(
      screen.getByText('Beacon reports that Drive is now disconnected.'),
    ).toBeVisible();
    expect(screen.queryByText(/verified/i)).toBeNull();
    expect(
      vi.mocked(request).mock.calls.filter(([, options]) => options?.method),
    ).toEqual([
      ['/api/drive/verify', { method: 'POST', redirect: 'error' }],
      ['/api/drive/connection', { method: 'DELETE', redirect: 'error' }],
    ]);
  });

  it('confirms a successful disconnect against current authenticated status', async () => {
    vi.mocked(request)
      .mockResolvedValueOnce(linked)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(linked);
    render(<GoogleDriveSettings />);
    expect(await screen.findByText(linked.providerEmail)).toBeVisible();
    expect(screen.getByText(/Clip uploads allowed/)).toBeVisible();
    expect(screen.queryByRole('link')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    expect(screen.queryByRole('button', { name: 'Verify' })).toBeNull();
    expect(
      await screen.findByText(/Drive still shows a connection/),
    ).toBeVisible();
    expect(
      screen.queryByText('Google Drive disconnected from Beacon.'),
    ).toBeNull();
    expect(screen.getByText('Connected')).toBeVisible();
    expect(vi.mocked(request).mock.calls.map(([path]) => path)).toEqual([
      '/api/drive/status',
      '/api/drive/connection',
      '/api/drive/status',
    ]);
  });
});
