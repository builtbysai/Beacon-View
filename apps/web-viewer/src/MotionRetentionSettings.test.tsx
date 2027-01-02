import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MotionRetentionSettings } from './MotionRetentionSettings';
import { SettingsAutosaveProvider } from './SettingsAutosave';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('MotionRetentionSettings', () => {
  it('loads and autosaves the household metadata-retention choice', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        json: () => Promise.resolve({ days: 30 }),
        ok: true,
        status: 200,
      })
      .mockResolvedValueOnce({
        json: () => Promise.resolve({ days: 7 }),
        ok: true,
        status: 200,
      });
    vi.stubGlobal('fetch', fetchMock);
    render(
      <SettingsAutosaveProvider>
        <MotionRetentionSettings />
      </SettingsAutosaveProvider>,
    );

    const duration = await screen.findByRole('combobox', {
      name: 'Keep motion history for',
    });
    expect(duration).toHaveValue('30');
    expect(
      Array.from(screen.getAllByRole('option'), (option) => option.textContent),
    ).toEqual(['1 day', '7 days', '30 days', '90 days']);
    fireEvent.change(duration, { target: { value: '7' } });

    await waitFor(() =>
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/motion-retention',
        expect.objectContaining({
          method: 'PUT',
          body: JSON.stringify({ days: 7 }),
        }),
      ),
    );
    await waitFor(() => expect(duration).toHaveValue('7'));
  });

  it('reads back a change after a lost response without repeating the write', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(Response.json({ days: 30 }))
      .mockRejectedValueOnce(new Error('response lost'))
      .mockResolvedValueOnce(Response.json({ days: 1 }));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <SettingsAutosaveProvider>
        <MotionRetentionSettings />
      </SettingsAutosaveProvider>,
    );
    expect(screen.queryByRole('combobox')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    const duration = await screen.findByRole('combobox');
    fireEvent.change(duration, { target: { value: '1' } });
    expect(duration).toBeDisabled();
    expect(duration).toHaveValue('30');
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveValue('1'));
    expect(
      fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT'),
    ).toHaveLength(1);
  });
  it('retries only a read when a duration write and reconciliation both fail', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ days: 30 }))
      .mockRejectedValueOnce(new Error('lost reply'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(Response.json({ days: 7 }));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <SettingsAutosaveProvider>
        <MotionRetentionSettings />
      </SettingsAutosaveProvider>,
    );
    const duration = await screen.findByRole('combobox');
    fireEvent.change(duration, { target: { value: '7' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Change could not be confirmed',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveValue('7'));
    expect(
      fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT'),
    ).toHaveLength(1);
  });
});
