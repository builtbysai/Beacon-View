import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';

/** A preview is an incidental viewing session, not a background camera wall.
 * Require a fresh mouse hover after any interruption. */
export function useHoverPreview(cameraId: string, available: boolean) {
  const timer = useRef<number | null>(null);
  const [previewCamera, setPreviewCamera] = useState<string | null>(null);
  const cancel = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    setPreviewCamera(null);
  }, []);

  useEffect(() => {
    cancel();
    const onVisibility = () => {
      if (document.hidden) cancel();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', cancel);
    window.addEventListener('pagehide', cancel);
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('pagehide', cancel);
    };
  }, [cameraId, available, cancel]);

  function start(event: PointerEvent) {
    if (
      !available ||
      event.pointerType !== 'mouse' ||
      document.hidden ||
      !window.matchMedia?.('(hover: hover) and (pointer: fine)').matches
    )
      return;
    cancel();
    timer.current = window.setTimeout(() => {
      timer.current = null;
      if (!document.hidden) setPreviewCamera(cameraId);
    }, 350);
  }

  return {
    previewing: available && previewCamera === cameraId,
    startHover: start,
    endHover: cancel,
  };
}
