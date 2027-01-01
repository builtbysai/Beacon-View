import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import {
  LivePlayerProvider,
  LivePlayerSlot,
  useStopLivePlayer,
} from './LivePlayerHost';

vi.mock('./LiveVideo', () => ({
  LiveVideo: ({
    onPictureInPictureChange,
  }: {
    onPictureInPictureChange?: (active: boolean) => void;
  }) => (
    <div data-testid="media-peer">
      <button onClick={() => onPictureInPictureChange?.(true)}>
        Float fixture
      </button>
    </div>
  ),
}));

afterEach(cleanup);

function Fixture() {
  const [visible, setVisible] = useState(false);
  const stop = useStopLivePlayer();
  return (
    <>
      <button onClick={() => setVisible(true)}>Open live view</button>
      <button onClick={() => setVisible(false)}>Leave live view</button>
      <button onClick={stop}>Clear session</button>
      {visible && (
        <LivePlayerSlot
          camera={{
            id: 'fixture',
            name: 'Synthetic camera',
          }}
        />
      )}
    </>
  );
}

describe('LivePlayerHost', () => {
  it('preserves ordinary picture-in-picture navigation but stops parked media when the session is cleared', async () => {
    render(
      <LivePlayerProvider>
        <Fixture />
      </LivePlayerProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open live view' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Float fixture' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Leave live view' }));
    expect(screen.getByTestId('media-peer')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear session' }));
    expect(screen.queryByTestId('media-peer')).not.toBeInTheDocument();
  });
});
