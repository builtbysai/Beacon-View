import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { request } from './api';
import { MailSettings } from './MailSettings';

vi.mock('./api', () => ({ request: vi.fn() }));
afterEach(cleanup);

it('orders edits and rolls a failed change back to the last saved value only', async () => {
  const api = vi.mocked(request);
  const choices = {
    'camera-added': true,
    'camera-removed': true,
    'guest-link': true,
    'member-removed': true,
    driveReminders: true,
    driveRestored: true,
  };
  let finish!: () => void;
  api
    .mockResolvedValueOnce(choices)
    .mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('offline'));
  const view = render(<MailSettings key="one" />);
  const camera = await screen.findByRole('switch', { name: 'Camera added' });
  fireEvent.click(camera);
  fireEvent.click(camera);
  fireEvent.click(screen.getByRole('switch', { name: 'Camera removed' }));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(3));
  expect(api.mock.calls[2]?.[1]?.body).toBe(
    JSON.stringify({ 'camera-removed': false }),
  );
  finish();
  await screen.findByRole('alert');
  expect(camera).not.toBeChecked();
  expect(
    screen.getByRole('switch', { name: 'Camera removed' }),
  ).not.toBeChecked();
  api.mockResolvedValueOnce({ ...choices, 'camera-removed': false });
  view.rerender(<MailSettings key="two" />);
  expect(screen.queryByRole('switch')).toBeNull();
  expect(
    await screen.findByRole('switch', { name: 'Camera added' }),
  ).toBeChecked();
});
