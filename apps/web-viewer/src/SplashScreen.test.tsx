import { cleanup, render, screen, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SplashScreen } from './SplashScreen';
import view from './assets/landing/view.webp';
import viewPreview from './assets/landing/view-preview.webp';

vi.mock('./GetBeaconSection', () => ({ GetBeaconSection: () => null }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('landing live-view photograph', () => {
  it('uses the preview until near the viewport and disconnects after loading', () => {
    let callback: IntersectionObserverCallback | undefined;
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(onIntersection: IntersectionObserverCallback) {
          callback = onIntersection;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );
    render(<SplashScreen onContinue={vi.fn()} />);
    const image = screen.getByRole('img', { name: /phone held in landscape/i });
    expect(image).toHaveAttribute('src', viewPreview);
    expect(observe).toHaveBeenCalledWith(image);
    act(() =>
      callback?.(
        [{ isIntersecting: false } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      ),
    );
    expect(image).toHaveAttribute('src', viewPreview);
    act(() =>
      callback?.(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      ),
    );
    expect(image).toHaveAttribute('src', view);
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('loads the original when observers are unavailable', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    render(<SplashScreen onContinue={vi.fn()} />);
    expect(
      screen.getByRole('img', { name: /phone held in landscape/i }),
    ).toHaveAttribute('src', view);
  });
});
