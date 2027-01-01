import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { markBusy } from './busy';
import { ApiError, request } from './api';
import { encryptClipChunked } from './clip-crypto';
import { friendlyError } from './friendly-errors';
import {
  captureFrameAsJpeg,
  ClipRecorder,
  DriveUploadError,
  encryptClip,
  MAX_CLIP_DURATION_MS,
  pickRecorderMimeType,
  recordingContainerType,
  sha256Hex,
  uploadClipToDrive,
} from './recording-capture';

export type ClipRecorderStatus =
  'idle' | 'starting' | 'recording' | 'uploading' | 'available' | 'failed';

export interface ClipRecorderState {
  status: ClipRecorderStatus;
  elapsedMs: number;
  error: string;
  /** The server's reason for a failure, e.g. `drive_reconnect_required`. */
  errorCode?: string | undefined;
}

function errorCode(error: unknown): string | undefined {
  return error instanceof ApiError ? error.code : undefined;
}

async function reportRecordingFailure(
  recordingId: string,
  reason: 'abandoned' | 'capture_failed' | 'upload_failed',
): Promise<boolean> {
  try {
    await request(`/api/recordings/${recordingId}/fail`, {
      body: JSON.stringify({ reason }),
      method: 'POST',
    });
    return true;
  } catch {
    // Recovery sweeps eventually release the recording if this best-effort
    // report cannot reach Beacon.
    return false;
  }
}

/** Best-effort thumbnail for a clip that just started recording -- never
 * awaited by the caller, never reported as a recording failure, and never
 * retried. See ADR 0078. */
async function uploadThumbnail(
  recordingId: string,
  stream: MediaStream,
  signal: AbortSignal,
): Promise<void> {
  try {
    const frame = await captureFrameAsJpeg(stream);
    if (signal.aborted) return;
    const encrypted = await encryptClip(frame);
    const checksumSha256 = await sha256Hex(encrypted.blob);
    if (signal.aborted) return;
    const session = await request<{ uploadUrl: string }>(
      `/api/recordings/${recordingId}/thumbnail-upload-session`,
      {
        signal,
        body: JSON.stringify({
          byteSize: encrypted.blob.size,
          checksumSha256,
          mimeType: 'image/jpeg',
          encryption: {
            dataKey: encrypted.dataKey,
            iv: encrypted.iv,
            version: 1,
          },
        }),
        method: 'POST',
      },
    );
    if (signal.aborted) return;
    const providerFileId = await uploadClipToDrive(
      session.uploadUrl,
      encrypted.blob,
      signal,
    );
    if (signal.aborted) return;
    await request(`/api/recordings/${recordingId}/thumbnail-complete`, {
      signal,
      body: JSON.stringify({ providerFileId }),
      method: 'POST',
    });
  } catch {
    // A clip without a thumbnail is still a complete, usable clip.
  }
}

interface PendingUpload {
  controller: AbortController;
  blob: Blob;
  checksumSha256: string;
  dataKey: string;
  durationMs: number;
  encryptionIv: string;
  mimeType: 'video/mp4' | 'video/webm';
  providerFileId?: string;
  recordingId: string;
  restartSession: boolean;
  uploadUrl?: string;
}

/** Captures a short clip locally and uploads it straight to the Drive
 * session Beacon opens for it -- used both by the live viewer (recording
 * the stream it's receiving) and by browser camera mode (recording its own
 * local getUserMedia stream). Beacon's server never sees the media. */
export function useClipRecorder(
  cameraId: string,
  allowed = true,
): {
  state: ClipRecorderState;
  start: (stream: MediaStream) => void;
  stop: () => void;
  /** Ends a recording in progress without uploading it -- for a capture
   * that can no longer be trusted (the source stream itself ended: a
   * dropped connection, a revoked permission, the camera closing) rather
   * than a normal stop. Reports `capture_failed` and surfaces `message` as
   * the failure reason instead of silently discarding the attempt. */
  abort: (message: string) => void;
  /** Clears a finished ('available' or 'failed') state back to 'idle' so
   * the control returns to "Record a short clip" -- a no-op while a
   * recording is actually in progress. */
  reset: () => void;
  retry: () => void;
  /** A finished clip is held here, waiting for a successful upload. */
  hasPendingUpload: boolean;
  supported: boolean;
} {
  const [state, setState] = useState<ClipRecorderState>({
    elapsedMs: 0,
    error: '',
    status: 'idle',
  });
  const recorderRef = useRef<ClipRecorder | null>(null);
  const recordingIdRef = useRef<string | null>(null);
  const tickRef = useRef<number | null>(null);
  const autoStopRef = useRef<number | null>(null);
  const pendingRef = useRef<PendingUpload | null>(null);
  // Admission may arrive after Stop, unmount or a camera change.
  const pendingStart = useRef<symbol | null>(null);
  const access = useRef<string | null>(null);
  const thumbnail = useRef<AbortController | null>(null);
  const attemptingRef = useRef(false);
  // The recording's own video track, watched for an unexpected 'ended'
  // event (permission revoked, camera closed by the OS, connection torn
  // down) -- see abort() below. Paired handler so it can be detached
  // without accidentally removing a listener meant for a later recording.
  const trackWatchRef = useRef<{
    track: MediaStreamTrack;
    onEnded: () => void;
  } | null>(null);

  const clearTimers = useCallback(() => {
    if (tickRef.current !== null) window.clearInterval(tickRef.current);
    if (autoStopRef.current !== null) window.clearTimeout(autoStopRef.current);
    tickRef.current = null;
    autoStopRef.current = null;
  }, []);

  const detachTrackWatch = useCallback(() => {
    const watch = trackWatchRef.current;
    if (watch) watch.track.removeEventListener('ended', watch.onEnded);
    trackWatchRef.current = null;
  }, []);

  const attemptUpload = useCallback(async (pending: PendingUpload) => {
    const { signal } = pending.controller;
    attemptingRef.current = true;
    setState({ elapsedMs: 0, error: '', status: 'uploading' });
    try {
      if (pending.restartSession) {
        const released = await reportRecordingFailure(
          pending.recordingId,
          'upload_failed',
        );
        if (signal.aborted) return;
        if (!released)
          throw new Error(
            'Beacon could not restart the upload. Check your connection and retry.',
          );
        delete pending.uploadUrl;
        delete pending.providerFileId;
        pending.restartSession = false;
      }
      if (!pending.uploadUrl) {
        const session = await request<{ uploadUrl: string }>(
          `/api/recordings/${pending.recordingId}/upload-session`,
          {
            signal,
            body: JSON.stringify({
              byteSize: pending.blob.size,
              checksumSha256: pending.checksumSha256,
              durationMs: pending.durationMs,
              mimeType: pending.mimeType,
              encryption: {
                dataKey: pending.dataKey,
                iv: pending.encryptionIv,
                version: 1,
              },
            }),
            method: 'POST',
          },
        );
        if (signal.aborted) return;
        pending.uploadUrl = session.uploadUrl;
      }
      if (!pending.providerFileId)
        pending.providerFileId = await uploadClipToDrive(
          pending.uploadUrl,
          pending.blob,
          signal,
        );
      if (signal.aborted) return;
      await request(`/api/recordings/${pending.recordingId}/complete`, {
        signal,
        body: JSON.stringify({ providerFileId: pending.providerFileId }),
        method: 'POST',
      });
      if (signal.aborted) return;
      pendingRef.current = null;
      setState({ elapsedMs: 0, error: '', status: 'available' });
    } catch (error) {
      if (signal.aborted) return;
      if (
        !pending.uploadUrl ||
        (error instanceof DriveUploadError &&
          (error.kind === 'authorization' || error.kind === 'session_expired'))
      )
        pending.restartSession = true;
      setState({
        elapsedMs: 0,
        error: friendlyError(
          error,
          'The clip couldn’t be uploaded. Try again.',
        ),
        errorCode: errorCode(error),
        status: 'failed',
      });
    } finally {
      if (!signal.aborted) attemptingRef.current = false;
    }
  }, []);

  /** Ends a recording whose source can no longer be trusted -- the stream
   * itself ended, not a normal stop. Discards rather than uploads: a clip
   * finalized from a torn-down stream would just be broken. Always
   * surfaces `message` as the failure reason instead of failing quietly. */
  const abort = useCallback(
    (message: string) => {
      thumbnail.current?.abort();
      thumbnail.current = null;
      const recorder = recorderRef.current;
      const recordingId = recordingIdRef.current;
      if (pendingStart.current) {
        pendingStart.current = null;
        setState({ elapsedMs: 0, error: message, status: 'failed' });
        return;
      }
      const pending = pendingRef.current;
      if (pending) {
        pendingRef.current = null;
        pending.controller.abort();
        attemptingRef.current = false;
        void reportRecordingFailure(pending.recordingId, 'abandoned');
        setState({ elapsedMs: 0, error: message, status: 'failed' });
        return;
      }
      if (!recorder) return;
      clearTimers();
      detachTrackWatch();
      recorder.discard();
      recorderRef.current = null;
      recordingIdRef.current = null;
      if (recordingId)
        void reportRecordingFailure(recordingId, 'capture_failed');
      setState({ elapsedMs: 0, error: message, status: 'failed' });
    },
    [clearTimers, detachTrackWatch],
  );

  useLayoutEffect(() => {
    access.current = allowed ? cameraId : null;
    return () => {
      access.current = null;
      abort('Recording canceled because camera access changed.');
    };
  }, [allowed, cameraId, abort]);

  const working = ['starting', 'recording', 'uploading'].includes(state.status);
  useEffect(() => (working ? markBusy('clip') : undefined), [working]);

  const stop = useCallback(() => {
    const recorder = recorderRef.current;
    const recordingId = recordingIdRef.current;
    if (!recorder || !recordingId) return;
    clearTimers();
    detachTrackWatch();
    setState((current) => ({ ...current, status: 'uploading' }));
    void (async () => {
      try {
        const { blob, durationMs } = await recorder.stop();
        if (recorderRef.current !== recorder) return;
        const encrypted = await encryptClipChunked(blob);
        if (recorderRef.current !== recorder) return;
        const pending: PendingUpload = {
          controller: new AbortController(),
          blob: encrypted.blob,
          checksumSha256: encrypted.sha256,
          dataKey: encrypted.dataKey,
          durationMs: Math.min(Math.max(durationMs, 1_000), 600_000),
          encryptionIv: encrypted.iv,
          mimeType: recordingContainerType(recorder.mimeType),
          recordingId,
          restartSession: false,
        };
        pendingRef.current = pending;
        recorderRef.current = null;
        recordingIdRef.current = null;
        await attemptUpload(pending);
      } catch (error) {
        if (recorderRef.current !== recorder) return;
        await reportRecordingFailure(recordingId, 'upload_failed');
        if (recorderRef.current !== recorder) return;
        setState({
          elapsedMs: 0,
          error: friendlyError(
            error,
            'The clip couldn’t be prepared for upload. Try recording again.',
          ),
          errorCode: errorCode(error),
          status: 'failed',
        });
      } finally {
        if (recorderRef.current === recorder) {
          recorderRef.current = null;
          recordingIdRef.current = null;
        }
      }
    })();
  }, [attemptUpload, clearTimers]);

  const start = useCallback(
    (stream: MediaStream) => {
      if (
        access.current !== cameraId ||
        pendingStart.current ||
        recorderRef.current ||
        pendingRef.current ||
        state.status === 'recording' ||
        state.status === 'uploading' ||
        state.status === 'starting'
      )
        return;
      const ticket = Symbol();
      pendingStart.current = ticket;
      setState({ elapsedMs: 0, error: '', status: 'starting' });
      void (async () => {
        try {
          const mimeType = pickRecorderMimeType();
          if (!mimeType) throw new Error('This browser cannot record video.');
          const created = await request<{ recording: { id: string } }>(
            '/api/recordings',
            { body: JSON.stringify({ cameraId }), method: 'POST' },
          );
          if (pendingStart.current !== ticket) {
            void reportRecordingFailure(created.recording.id, 'abandoned');
            return;
          }
          recordingIdRef.current = created.recording.id;
          if (stream.getVideoTracks?.()[0]?.readyState === 'ended')
            throw new Error('The camera stream ended before recording began.');
          const recorder = new ClipRecorder(stream, mimeType);
          recorderRef.current = recorder;
          recorder.start();
          pendingStart.current = null;
          thumbnail.current?.abort();
          thumbnail.current = new AbortController();
          void uploadThumbnail(
            created.recording.id,
            stream,
            thumbnail.current.signal,
          );
          const track =
            typeof stream.getVideoTracks === 'function'
              ? stream.getVideoTracks()[0]
              : undefined;
          if (track && typeof track.addEventListener === 'function') {
            const onEnded = () =>
              abort(
                'Recording stopped because the camera stream ended unexpectedly.',
              );
            track.addEventListener('ended', onEnded);
            trackWatchRef.current = { onEnded, track };
          }
          setState({ elapsedMs: 0, error: '', status: 'recording' });
          const startedAt = Date.now();
          tickRef.current = window.setInterval(() => {
            setState((current) =>
              current.status === 'recording'
                ? { ...current, elapsedMs: Date.now() - startedAt }
                : current,
            );
          }, 500);
          autoStopRef.current = window.setTimeout(stop, MAX_CLIP_DURATION_MS);
        } catch (error) {
          if (pendingStart.current !== ticket) return;
          pendingStart.current = null;
          const recordingId = recordingIdRef.current;
          if (recordingId)
            void reportRecordingFailure(recordingId, 'capture_failed');
          recorderRef.current?.discard();
          detachTrackWatch();
          recorderRef.current = null;
          recordingIdRef.current = null;
          setState({
            elapsedMs: 0,
            error: friendlyError(error, 'Recording couldn’t start. Try again.'),
            errorCode: errorCode(error),
            status: 'failed',
          });
        }
      })();
    },
    [abort, cameraId, detachTrackWatch, state.status, stop],
  );

  const reset = useCallback(() => {
    const pending = pendingRef.current;
    if (pending && !attemptingRef.current) {
      pendingRef.current = null;
      void reportRecordingFailure(pending.recordingId, 'abandoned');
    }
    setState((current) =>
      current.status === 'available' || current.status === 'failed'
        ? { elapsedMs: 0, error: '', status: 'idle' }
        : current,
    );
  }, []);

  const retry = useCallback(() => {
    const pending = pendingRef.current;
    if (!pending || attemptingRef.current) return;
    void attemptUpload(pending);
  }, [attemptUpload]);

  return {
    abort,
    hasPendingUpload: pendingRef.current !== null,
    reset,
    retry,
    start,
    state,
    stop,
    supported: pickRecorderMimeType() !== null,
  };
}
