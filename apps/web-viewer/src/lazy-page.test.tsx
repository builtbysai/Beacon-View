import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { lazyPage } from './lazy-page';
import { markBusy } from './busy';

describe('lazy section recovery', () => {
  it('keeps navigation mounted on stale chunk failure and does not reload during active work', async () => {
    const Section = lazyPage(() =>
      Promise.reject(
        new TypeError('Failed to fetch dynamically imported module'),
      ),
    );
    const done = markBusy('synthetic recording');
    try {
      render(
        <>
          <nav>Navigation</nav>
          <Section />
        </>,
      );
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'This section couldn’t load',
      );
      expect(screen.getByRole('navigation')).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Reload Beacon' }));
      expect(
        screen.getByText(
          'Finish active viewing or recording before reloading.',
        ),
      ).toBeVisible();
    } finally {
      done();
    }
  });
  it('renders a normally loaded page', async () => {
    const Section = lazyPage(() =>
      Promise.resolve({
        default: () => <p>Loaded page</p>,
      }),
    );
    render(<Section />);
    expect(await screen.findByText('Loaded page')).toBeVisible();
  });
});
