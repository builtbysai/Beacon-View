import { act, cleanup, renderHook } from '@testing-library/react';
import type { PointerEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useHoverPreview } from './useHoverPreview';

const pointer = (pointerType: string) => ({ pointerType }) as PointerEvent;

describe('hover preview lifecycle', () => {
  let hidden: boolean;
  beforeEach(() => {
    vi.useFakeTimers();
    hidden = false;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: true }));
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('cancels pending and active preview when access changes, without silently restarting', () => {
    const { result, rerender } = renderHook(
      ({ id, available }) => useHoverPreview(id, available),
      { initialProps: { id: 'camera-a', available: true } },
    );
    act(() => result.current.startHover(pointer('mouse')));
    act(() => {
      vi.advanceTimersByTime(200);
    });
    rerender({ id: 'camera-a', available: false });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(result.current.previewing).toBe(false);
    rerender({ id: 'camera-a', available: true });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(result.current.previewing).toBe(false);
    act(() => result.current.startHover(pointer('mouse')));
    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(result.current.previewing).toBe(true);
    rerender({ id: 'camera-b', available: true });
    expect(result.current.previewing).toBe(false);
  });

  it('stops on tab hiding, blur, pointer exit and ignores touch input', () => {
    const { result } = renderHook(() => useHoverPreview('camera-a', true));
    act(() => result.current.startHover(pointer('touch')));
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(result.current.previewing).toBe(false);
    act(() => result.current.startHover(pointer('mouse')));
    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(result.current.previewing).toBe(true);
    act(() => {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(result.current.previewing).toBe(false);
    act(() => {
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(result.current.previewing).toBe(false);
    act(() => result.current.startHover(pointer('mouse')));
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(result.current.previewing).toBe(false);
    act(() => result.current.startHover(pointer('mouse')));
    act(() => {
      vi.advanceTimersByTime(350);
    });
    act(() => result.current.endHover());
    expect(result.current.previewing).toBe(false);
  });
});
