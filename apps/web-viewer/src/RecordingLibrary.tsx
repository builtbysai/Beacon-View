import { utcTimestamp } from './utc-timestamp';
import { useEffect, useMemo, useRef, useState } from 'react';

import { ApiError, request } from './api';
import { friendlyError } from './friendly-errors';
import { ModalDialog } from './ModalDialog';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { OverflowMenu } from './OverflowMenu';
import { downloadBlob } from './browser-download';
import {
  extensionForRecordingMime,
  loadRecordingForPlayback,
  loadRecordingThumbnail,
} from './recording-playback';
import { recordingStatusLabels } from './recording-status';
import { ShareClipDialog } from './ShareClipDialog';
import './EventsShared.css';
import './RecordingLibrary.css';

interface RecordingSummary {
  id: string;
  cameraId: string;
  cameraName: string;
  deviceName: string;
  status:
    | 'requested'
    | 'recording'
    | 'uploading'
    | 'available'
    | 'failed'
    | 'deleting';
  durationMs: number | null;
  createdAt: string | null;
  timestamp: number | null;
  triggerMotionEventId?: string | null;
  hasThumbnail?: boolean;
}

/** Fetches and decrypts a clip's thumbnail lazily, once, when this row is
 * rendered -- falling back to the generic icon silently on any failure
 * (missing, not yet uploaded, or this viewer lacks camera access). */
function ClipThumbnail({ recordingId }: { recordingId: string }) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    void loadRecordingThumbnail(recordingId)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        // The generic icon below covers every failure case.
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [recordingId]);

  return url ? (
    <img className="clips-thumb-image" src={url} alt="" />
  ) : (
    <Icon name="film" />
  );
}

interface CameraOption {
  id: string;
  name: string;
  deviceName: string;
}

// The API emits UTC toISOString(). Accept whole seconds too, but reject
// calendar rollovers and browser-specific parsing. Viewer clocks can lag the
// server, so keep valid future instants dated and outside elapsed windows.
function clipDate(value: unknown) {
  const timestamp = utcTimestamp(value);
  return {
    createdAt: timestamp === null ? null : new Date(timestamp).toISOString(),
    timestamp,
  };
}

function recordingTime(value: number): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(value);
}

function formatDuration(ms: number | null | undefined): string | null {
  if (!ms || ms <= 0) return null;
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function RecordingLibrary({
  cameras = [],
  canDelete = false,
  canShare = false,
  onOpenEvent,
  onOpenCameras,
  focusRecordingId = null,
  onFocusHandled,
  bookmarkStorageKey,
}: {
  bookmarkStorageKey?: string;
  cameras?: CameraOption[];
  /** Only the household owner can delete a clip (matches the backend's
   * DELETE /api/recordings gate); everyone with camera access can still
   * play and download it, matching the playback endpoint. */
  canDelete?: boolean;
  /** Only the household owner can create an external share link (matches
   * POST /api/recordings/:id/share-links). */
  canShare?: boolean;
  /** Jumps to the Activity entry that caused this clip -- present only
   * when the clip has a `triggerMotionEventId`. */
  onOpenEvent?: (motionEventId: string) => void;
  onOpenCameras?: () => void;
  /** A recording to scroll to and highlight right after this view mounts,
   * set by the Activity tab's "View clip" action. */
  focusRecordingId?: string | null;
  onFocusHandled?: () => void;
}) {
  const [recordings, setRecordings] = useState<RecordingSummary[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [listError, setListError] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [playback, setPlayback] = useState<{
    clip: RecordingSummary;
    url?: string;
    error?: string;
  } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<RecordingSummary | null>(
    null,
  );
  // Lock synchronously, before React disables the controls.
  const removing = useRef(false);
  const [removingClip, setRemovingClip] = useState(false);
  const removalStatus = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (removingClip) removalStatus.current?.focus();
  }, [removingClip]);
  // A paginated response can still contain an acknowledged ID. App keys
  // the library by account, household, role and membership revision.
  const removed = useRef(new Set<string>());
  const [removalMessage, setRemovalMessage] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (removalMessage && document.activeElement === document.body)
      refreshButton.current?.focus();
  }, [removalMessage]);
  const [shareTarget, setShareTarget] = useState<RecordingSummary | null>(null);
  const [search, setSearch] = useState('');
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [bookmarkNotice, setBookmarkNotice] = useState('');
  const [bookmarks, setBookmarks] = useState<string[]>(() => {
    if (!bookmarkStorageKey) return [];
    try {
      const raw = localStorage.getItem(bookmarkStorageKey);
      if (!raw || raw.length > 128_000) return [];
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed)
        ? [
            ...new Set(
              parsed.filter(
                (id): id is string =>
                  typeof id === 'string' && id.length > 0 && id.length <= 200,
              ),
            ),
          ].slice(0, 500)
        : [];
    } catch {
      return [];
    }
  });

  const bookmarksRef = useRef(bookmarks);
  const mounted = useRef(true);

  function saveBookmarks(next: string[]) {
    if (!mounted.current) return;
    bookmarksRef.current = next;
    setBookmarks(next);
    setBookmarkNotice('');
    if (!bookmarkStorageKey) return;
    try {
      localStorage.setItem(bookmarkStorageKey, JSON.stringify(next));
    } catch {
      setBookmarkNotice(
        'Stars work for this visit, but this browser could not save them.',
      );
    }
  }

  function toggleBookmark(id: string) {
    const current = bookmarksRef.current;
    if (current.includes(id))
      saveBookmarks(current.filter((item) => item !== id));
    else if (current.length >= 500)
      setBookmarkNotice('Remove a star before adding another (500 maximum).');
    else saveBookmarks([...current, id]);
  }
  const [cameraFilter, setCameraFilter] = useState('all');
  const [timeFilter, setTimeFilter] = useState('all');
  const abortRef = useRef<AbortController | null>(null);
  const urlRef = useRef<string | null>(null);
  // A disabled Play button loses focus before the dialog mounts.
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const closeClipRef = useRef<HTMLButtonElement>(null);
  const highlightRef = useRef<HTMLLIElement | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      abortRef.current?.abort();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);

  // Activity mounts a new library. Keep the pending search local to this scope.
  const [target, setTarget] = useState(focusRecordingId);
  const [notice, setNotice] = useState('');
  // The initial list is shared with normal browsing. Bound extra requests per action.
  const searchBatch = 3;
  const [remaining, setRemaining] = useState(searchBatch);
  const visited = useRef(new Set<string>());
  const listRequest = useRef<AbortController | null>(null);

  async function refresh(append = false) {
    if (removing.current) return;
    setError('');
    setListError(false);
    setNotice('');
    listRequest.current?.abort();
    const controller = new AbortController();
    listRequest.current = controller;
    const { signal } = controller;
    if (!append) visited.current.clear();
    if (append) setLoadingMore(true);
    else setRefreshing(true);
    try {
      const next = append ? cursor : null;
      const result = await request<{
        recordings: (Omit<RecordingSummary, 'timestamp' | 'createdAt'> & {
          createdAt?: unknown;
        })[];
        nextCursor: string | null;
      }>(
        `/api/recordings${next ? `?cursor=${encodeURIComponent(next)}` : ''}`,
        { signal },
      );
      if (signal.aborted) return;
      if (!Array.isArray(result.recordings))
        throw new Error('Invalid recording list');
      if (
        result.nextCursor != null &&
        (typeof result.nextCursor !== 'string' ||
          !result.nextCursor ||
          result.nextCursor.length > 2048)
      )
        throw new Error('Invalid clip cursor');
      const page = result.recordings
        .filter((clip) => !removed.current.has(clip.id))
        .map((clip) => ({
          ...clip,
          ...clipDate(clip.createdAt),
        }));
      // Reconcile against the dialogs open when the response arrives.
      const unavailable = (clip: RecordingSummary) => {
        const updated = page.find((item) => item.id === clip.id);
        return updated ? updated.status !== clip.status : !append;
      };
      if (playing.current && unavailable(playing.current)) closePlayback();
      setShareTarget((clip) => (clip && unavailable(clip) ? null : clip));
      setConfirmDelete((clip) => (clip && unavailable(clip) ? null : clip));
      setRecordings((current) => {
        if (!append) return page;
        const combined = new Map(
          (current ?? []).map((clip) => [clip.id, clip]),
        );
        for (const clip of page) combined.set(clip.id, clip);
        return [...combined.values()];
      });
      if (next) visited.current.add(next);
      if (result.nextCursor && visited.current.has(result.nextCursor)) {
        setCursor(null);
        setNotice('Couldn’t load older clips. Refresh to try again.');
        if (!page.some((clip) => clip.id === target)) setTarget(null);
      } else setCursor(result.nextCursor ?? null);
    } catch {
      if (signal.aborted) return;
      setError('Your clips couldn’t be loaded. Try again.');
      setListError(true);
      setRecordings((current) => current ?? []);
    } finally {
      if (!signal.aborted) {
        setLoadingMore(false);
        setRefreshing(false);
      }
    }
  }

  useEffect(() => {
    if (target) onFocusHandled?.();
    void refresh(false);
    return () => listRequest.current?.abort();
  }, []);

  useEffect(() => {
    if (!playback && !shareTarget && !busyId && triggerRef.current) {
      const trigger = triggerRef.current;
      triggerRef.current = null;
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
    }
  }, [playback, shareTarget, busyId]);

  const playing = useRef<RecordingSummary | null>(null);

  function closePlayback() {
    playing.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    setPlayback(null);
    setBusyId(null);
  }

  async function play(recording: RecordingSummary) {
    setTarget(null);
    setNotice('');
    closePlayback();
    const controller = new AbortController();
    abortRef.current = controller;
    playing.current = recording;
    setPlayback({ clip: recording });
    setBusyId(recording.id);
    setError('');
    try {
      const blob = await loadRecordingForPlayback(
        recording.id,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      urlRef.current = url;
      setPlayback({ clip: recording, url });
    } catch (caught) {
      if (!controller.signal.aborted)
        setPlayback({
          clip: recording,
          error: friendlyError(
            caught,
            'The clip couldn’t be played. Try again.',
          ),
        });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBusyId(null);
      }
    }
  }

  async function downloadRecording(recording: RecordingSummary) {
    setBusyId(recording.id);
    setError('');
    try {
      const blob = await loadRecordingForPlayback(recording.id);
      if (!mounted.current) return;
      const stamp =
        recording.createdAt?.slice(0, 19).replace(/[:T]/g, '-') ??
        'unknown-date';
      downloadBlob(
        blob,
        `beacon-${recording.cameraName.toLowerCase().replace(/[^a-z0-9_-]+/g, '-')}-${stamp}.${extensionForRecordingMime(blob.type)}`,
      );
    } catch (caught) {
      setError(
        friendlyError(caught, 'The clip couldn’t be downloaded. Try again.'),
      );
    } finally {
      setBusyId(null);
    }
  }

  async function removeRecording(recording: RecordingSummary) {
    if (
      !canDelete ||
      removing.current ||
      busyId ||
      removed.current.has(recording.id)
    )
      return;
    removing.current = true;
    setRemovingClip(true);
    listRequest.current?.abort();
    setLoadingMore(false);
    setRefreshing(false);
    setTarget(null);
    if (playing.current) closePlayback();
    setShareTarget(null);
    setBusyId(recording.id);
    setRemovalMessage('');
    setError('');
    try {
      await request(
        `/api/recordings/${recording.id}`,
        { method: 'DELETE', redirect: 'error' },
        204,
      );
      if (!mounted.current) return;
      removed.current.add(recording.id);
      setRecordings(
        (current) =>
          current?.filter((item) => item.id !== recording.id) ?? null,
      );
      const current = bookmarksRef.current;
      if (current.includes(recording.id))
        saveBookmarks(current.filter((id) => id !== recording.id));
      setRemovalMessage(
        recording.status === 'failed'
          ? 'Failed entry removed from Clips. Files may remain in Drive.'
          : 'Removed from Clips. Files may remain in Google Drive.',
      );
    } catch (caught) {
      if (!mounted.current) return;
      setRemovalMessage(
        caught instanceof ApiError && caught.status === 403
          ? 'Removal denied. Refresh Clips to check your access.'
          : 'Couldn’t confirm removal. Refresh Clips before trying again. Files may remain in Google Drive.',
      );
    } finally {
      removing.current = false;
      if (mounted.current) {
        setBusyId(null);
        setConfirmDelete(null);
        setRemovingClip(false);
      }
    }
  }

  const filtered = useMemo(() => {
    if (!recordings) return [];
    let result = recordings;
    if (bookmarkedOnly)
      result = result.filter((recording) => bookmarks.includes(recording.id));
    if (cameraFilter !== 'all')
      result = result.filter((r) => r.cameraId === cameraFilter);
    if (timeFilter !== 'all') {
      const now = Date.now();
      const since = now - (timeFilter === '24' ? 1 : 7) * 86_400_000;
      result = result.filter(
        (r) =>
          r.timestamp !== null && r.timestamp >= since && r.timestamp <= now,
      );
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      result = result.filter(
        (r) =>
          r.cameraName.toLowerCase().includes(q) ||
          r.deviceName.toLowerCase().includes(q),
      );
    }
    return [...result].sort((a, b) => {
      if (a.timestamp === b.timestamp) return 0;
      if (a.timestamp === null) return 1;
      if (b.timestamp === null) return -1;
      return b.timestamp - a.timestamp;
    });
  }, [recordings, cameraFilter, timeFilter, search, bookmarks, bookmarkedOnly]);

  const groups = new Map<string, RecordingSummary[]>();
  for (const recording of filtered) {
    if (recording.timestamp === null) {
      const unknown = groups.get('Unknown date') ?? [];
      unknown.push(recording);
      groups.set('Unknown date', unknown);
      continue;
    }
    const occurred = new Date(recording.timestamp);
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    let label = occurred.toLocaleDateString(undefined, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
    if (occurred.toDateString() === today.toDateString()) label = 'Today';
    else if (occurred.toDateString() === yesterday.toDateString())
      label = 'Yesterday';
    groups.set(label, [...(groups.get(label) ?? []), recording]);
  }

  const match = target && recordings?.find((clip) => clip.id === target);
  const finding = Boolean(
    target &&
    !listError &&
    !match &&
    (refreshing ||
      loadingMore ||
      recordings === null ||
      (cursor && remaining > 0)),
  );
  useEffect(() => {
    if (!target || !recordings || refreshing || loadingMore || listError)
      return;
    if (match) {
      setTarget(null);
      if (!filtered.includes(match)) {
        setNotice(
          'The Activity clip is hidden by your filters. Clear filters to see it.',
        );
        return;
      }
      highlightRef.current?.scrollIntoView?.({ block: 'center' });
      if (match.status === 'available') void play(match);
      else setNotice('This clip is unavailable for playback.');
    } else if (!cursor) {
      setNotice(
        'This clip couldn’t be found. It may have expired or access may have changed.',
      );
      setTarget(null);
    } else if (remaining > 0) {
      setRemaining(remaining - 1);
      void refresh(true);
    }
  }, [
    target,
    recordings,
    refreshing,
    loadingMore,
    listError,
    cursor,
    remaining,
    match,
    filtered,
  ]);

  function cancelSearch() {
    if (loadingMore) {
      listRequest.current?.abort();
      setLoadingMore(false);
    }
    setTarget(null);
  }

  const hasClips = Boolean(recordings?.length || cursor);
  const hasFilters =
    bookmarkedOnly ||
    cameraFilter !== 'all' ||
    timeFilter !== 'all' ||
    Boolean(search.trim());
  const starsOnly =
    bookmarkedOnly &&
    !search.trim() &&
    cameraFilter === 'all' &&
    timeFilter === 'all';
  const clearFilters = () => {
    setBookmarkedOnly(false);
    setCameraFilter('all');
    setTimeFilter('all');
    setSearch('');
    searchInput.current?.focus();
  };

  return (
    <div className="clips-container">
      <div
        role="status"
        className="clips-context"
        hidden={!removalMessage && !(removingClip && !confirmDelete)}
      >
        {removingClip && !confirmDelete
          ? 'Removing from Clips…'
          : removalMessage}
      </div>
      {notice && (
        <p role="status" className="clips-context">
          {notice}
        </p>
      )}
      {finding ? (
        <div className="clips-empty-actions">
          <span role="status">Finding your clip…</span>
          <button
            type="button"
            className="btn secondary"
            onClick={cancelSearch}
          >
            Cancel
          </button>
        </div>
      ) : (
        target &&
        cursor &&
        !listError &&
        !match && (
          <div className="clips-empty-actions">
            <span role="status">Clip not found yet.</span>
            <button
              type="button"
              className="btn secondary"
              onClick={() => setRemaining(searchBatch)}
            >
              Continue searching
            </button>
            <button
              className="btn secondary"
              type="button"
              onClick={cancelSearch}
            >
              Cancel
            </button>
          </div>
        )
      )}
      {hasClips && !finding && (
        <>
          <div className="clips-toolbar" role="group" aria-label="Clip filters">
            <label className="events-search">
              <span className="icon-wrapper">
                <Icon name="search" />
              </span>
              <input
                ref={searchInput}
                type="search"
                aria-label="Search clips"
                placeholder="Search clips"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <button
              className="clips-tool btn secondary"
              type="button"
              aria-label="Refresh"
              ref={refreshButton}
              title="Refresh"
              disabled={refreshing || loadingMore || removingClip}
              onClick={() => void refresh(false)}
            >
              <Icon name="refresh" />
            </button>
            <select
              className="events-select clips-camera-filter"
              value={cameraFilter}
              onChange={(e) => setCameraFilter(e.target.value)}
              aria-label="Filter clips by camera"
            >
              <option value="all">All devices</option>
              {cameras.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.deviceName}
                </option>
              ))}
            </select>
            <select
              className="events-select clips-time-filter"
              value={timeFilter}
              onChange={(e) => setTimeFilter(e.target.value)}
              aria-label="Filter clips by time"
            >
              <option value="24">Last 24 hours</option>
              <option value="7">Last 7 days</option>
              <option value="all">All time</option>
            </select>
            <button
              type="button"
              className="clips-star-filter btn secondary"
              aria-label="Starred"
              aria-pressed={bookmarkedOnly}
              onClick={() => setBookmarkedOnly(!bookmarkedOnly)}
            >
              <Icon name="star" /> <span>Starred</span>
            </button>
          </div>
          {bookmarkedOnly && (
            <p className="clips-context">
              Stars stay in this browser and don't prevent clips from expiring.
            </p>
          )}
        </>
      )}
      {bookmarkNotice && (
        <p className="clips-context" role="status">
          {bookmarkNotice}
        </p>
      )}
      {error && (
        <div className="clips-error">
          <p className="recording-library-error" role="alert">
            {error}
          </p>
          {listError && (
            <button
              type="button"
              className="btn secondary"
              disabled={refreshing || loadingMore || removingClip}
              onClick={() => void refresh(Boolean(target && cursor))}
            >
              Retry
            </button>
          )}
        </div>
      )}

      {finding ? null : recordings === null || (!hasClips && refreshing) ? (
        <p className="clips-context" role="status">
          Loading clips…
        </p>
      ) : !hasClips && error ? null : filtered.length === 0 ? (
        <div className="clips-empty">
          <Icon name={hasClips && bookmarkedOnly ? 'star' : 'film'} />
          <h3 aria-live="polite">
            {!hasClips
              ? 'No recorded clips yet.'
              : cursor || listError || notice
                ? 'No matches in loaded clips'
                : starsOnly
                  ? 'No starred clips'
                  : 'No matching clips'}
          </h3>
          <p>
            {!hasClips
              ? 'Record from a camera to see clips here.'
              : cursor && !target
                ? 'Load more to check older clips with these filters.'
                : starsOnly && !cursor && !listError && !notice
                  ? 'Star a clip to find it quickly here.'
                  : 'Try a different search or filter.'}
          </p>
          <div className="clips-empty-actions">
            {!hasClips ? (
              <>
                {onOpenCameras && (
                  <button
                    className="btn primary"
                    type="button"
                    onClick={onOpenCameras}
                  >
                    View cameras
                  </button>
                )}
                <button
                  className="btn secondary"
                  type="button"
                  disabled={refreshing || loadingMore || removingClip}
                  onClick={() => void refresh(false)}
                >
                  <Icon name="refresh" /> Refresh
                </button>
              </>
            ) : (
              hasFilters && (
                <button
                  className="btn secondary"
                  type="button"
                  onClick={clearFilters}
                >
                  Clear filters
                </button>
              )
            )}
          </div>
        </div>
      ) : (
        Array.from(groups, ([day, entries]) => (
          <section className="events-day" key={day} aria-label={day}>
            <h2 className="events-daytitle">{day}</h2>
            <ul className="clips-feed events-feed">
              {entries.map((recording) => {
                const duration = formatDuration(recording.durationMs);
                const isHighlighted = recording.id === target;
                return (
                  <li
                    key={recording.id}
                    ref={isHighlighted ? highlightRef : undefined}
                    className={`clips-row${isHighlighted ? ' is-highlighted' : ''}`}
                  >
                    <div className="clips-thumb" aria-hidden="true">
                      {recording.status === 'available' &&
                      recording.hasThumbnail ? (
                        <ClipThumbnail recordingId={recording.id} />
                      ) : (
                        <Icon name="film" />
                      )}
                    </div>
                    <div className="clips-info">
                      <div className="clips-title">
                        <strong>{recording.cameraName}</strong>
                        {duration && (
                          <span className="clips-duration">{duration}</span>
                        )}
                      </div>
                      <span className="clips-meta">
                        {recording.deviceName} &middot;{' '}
                        {recording.timestamp === null ? (
                          'Unknown date'
                        ) : (
                          <time
                            dateTime={recording.createdAt ?? undefined}
                            title={recordingTime(recording.timestamp)}
                          >
                            {new Intl.DateTimeFormat(undefined, {
                              timeStyle: 'short',
                            }).format(recording.timestamp)}
                          </time>
                        )}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="clips-star btn secondary icon-btn"
                      aria-label={
                        bookmarks.includes(recording.id)
                          ? 'Unstar clip'
                          : 'Star clip'
                      }
                      title={
                        bookmarks.includes(recording.id)
                          ? 'Unstar clip'
                          : 'Star clip'
                      }
                      aria-pressed={bookmarks.includes(recording.id)}
                      disabled={busyId === recording.id}
                      onClick={() => toggleBookmark(recording.id)}
                    >
                      <Icon name="star" />
                    </button>
                    <div className="clips-actions">
                      {recording.status === 'available' ? (
                        <>
                          <button
                            className="btn secondary clips-play"
                            aria-label="Play clip"
                            disabled={busyId !== null}
                            onClick={(event) => {
                              triggerRef.current = event.currentTarget;
                              void play(recording);
                            }}
                            type="button"
                          >
                            {removingClip && busyId === recording.id
                              ? 'Removing…'
                              : busyId === recording.id &&
                                  playback?.clip.id !== recording.id
                                ? 'Opening…'
                                : 'Play'}
                          </button>
                        </>
                      ) : recording.status === 'failed' ? (
                        <>
                          <span className="recording-library-status">
                            {recordingStatusLabels[recording.status]}
                          </span>
                          {canDelete && (
                            <button
                              className="btn secondary"
                              disabled={busyId !== null}
                              onClick={() => setConfirmDelete(recording)}
                              type="button"
                            >
                              {busyId === recording.id ? 'Removing…' : 'Remove'}
                            </button>
                          )}
                        </>
                      ) : (
                        <span className="recording-library-status">
                          {recordingStatusLabels[recording.status]}
                        </span>
                      )}
                      {(recording.status === 'available' ||
                        (recording.triggerMotionEventId && onOpenEvent)) && (
                        <OverflowMenu
                          label={`Clip options for ${recording.cameraName}`}
                          buttonClassName="btn secondary icon-btn"
                          anchorClassName="clips-overflow-anchor"
                          menuClassName="camera-tile-menu clips-overflow-popup"
                        >
                          {(close) => (
                            <>
                              {recording.status === 'available' && (
                                <>
                                  <button
                                    role="menuitem"
                                    type="button"
                                    disabled={busyId !== null}
                                    onClick={() => {
                                      close();
                                      void downloadRecording(recording);
                                    }}
                                  >
                                    <Icon name="download" /> Download clip
                                  </button>
                                  {canShare && (
                                    <button
                                      role="menuitem"
                                      type="button"
                                      disabled={busyId !== null}
                                      onClick={() => {
                                        close();
                                        setShareTarget(recording);
                                      }}
                                    >
                                      <Icon name="share" /> Share clip
                                    </button>
                                  )}
                                </>
                              )}
                              {recording.triggerMotionEventId &&
                                onOpenEvent && (
                                  <button
                                    role="menuitem"
                                    type="button"
                                    onClick={() => {
                                      close();
                                      onOpenEvent(
                                        recording.triggerMotionEventId!,
                                      );
                                    }}
                                  >
                                    <Icon name="activity" /> View event
                                  </button>
                                )}
                              {recording.status === 'available' &&
                                canDelete && (
                                  <button
                                    role="menuitem"
                                    className="danger"
                                    type="button"
                                    disabled={busyId !== null}
                                    onClick={() => {
                                      close();
                                      setConfirmDelete(recording);
                                    }}
                                  >
                                    <Icon name="trash" /> Delete clip
                                  </button>
                                )}
                            </>
                          )}
                        </OverflowMenu>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}

      {cursor && !target && (
        <div className="events-bottom">
          {hasFilters && filtered.length > 0 && (
            <p className="clips-context">Filters only include loaded clips.</p>
          )}
          <button
            className="btn secondary"
            onClick={() => void refresh(true)}
            disabled={loadingMore || refreshing || removingClip}
            type="button"
          >
            {loadingMore ? 'Loading…' : 'Load more'}
          </button>
        </div>
      )}

      {recordings !== null && !error && (
        <details className="clips-storage-details">
          <summary>
            <Icon name="lock" /> Clip storage
          </summary>
          <p>
            Clips are encrypted before upload to your connected Google Drive.
            Beacon’s server can unlock them for playback; Google cannot read the
            video. Stars do not change clip retention.
          </p>
        </details>
      )}

      {playback && (
        <ModalDialog labelledBy="clip-heading" onDismiss={closePlayback}>
          <div className="recording-library-player">
            <header>
              <h2 id="clip-heading">{playback.clip.cameraName}</h2>
              <button
                className="btn secondary"
                ref={closeClipRef}
                onClick={closePlayback}
                type="button"
              >
                Close clip
              </button>
            </header>
            <p>
              {playback.clip.deviceName} ·{' '}
              {playback.clip.timestamp === null ? (
                'Unknown date'
              ) : (
                <time dateTime={playback.clip.createdAt ?? undefined}>
                  {recordingTime(playback.clip.timestamp)}
                </time>
              )}
              {playback.clip.durationMs && playback.clip.durationMs > 0
                ? ' · ' + formatDuration(playback.clip.durationMs)
                : null}
            </p>
            {playback.error ? (
              <div>
                <p role="alert">{playback.error}</p>
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => {
                    closeClipRef.current?.focus();
                    void play(playback.clip);
                  }}
                >
                  Retry playback
                </button>
              </div>
            ) : playback.url ? (
              <video
                key={playback.url}
                aria-label="Recorded clip"
                controls
                playsInline
                src={playback.url}
                onError={() => {
                  if (urlRef.current !== playback.url) return;
                  if (urlRef.current) URL.revokeObjectURL(urlRef.current);
                  urlRef.current = null;
                  setPlayback({
                    clip: playback.clip,
                    error:
                      'This browser could not play the clip. Try another browser or download the file.',
                  });
                }}
              />
            ) : (
              <p role="status">Loading and decrypting clip…</p>
            )}
            <div className="clip-player-actions">
              <button
                type="button"
                className="btn secondary"
                disabled={busyId !== null}
                onClick={() => {
                  const target = playback.clip;
                  closePlayback();
                  void downloadRecording(target);
                }}
              >
                Download clip
              </button>
              {canShare && (
                <button
                  type="button"
                  className="btn secondary"
                  disabled={busyId !== null}
                  onClick={() => {
                    closePlayback();
                    setShareTarget(playback.clip);
                  }}
                >
                  Share clip
                </button>
              )}
            </div>
          </div>
        </ModalDialog>
      )}
      {canDelete && confirmDelete && (
        <ConfirmDialog
          title={
            confirmDelete.status === 'failed'
              ? 'Remove failed recording?'
              : 'Delete clip?'
          }
          description={
            <span
              role="status"
              tabIndex={-1}
              ref={removalStatus}
              className="clip-removal-status"
            >
              {removingClip ? (
                'Removing from Clips…'
              ) : (
                <>
                  {confirmDelete.cameraName} ·{' '}
                  {confirmDelete.timestamp === null
                    ? 'Unknown date'
                    : recordingTime(confirmDelete.timestamp)}
                  <br />
                  {confirmDelete.status === 'failed'
                    ? 'This removes the failed entry from Clips.'
                    : 'Beacon will ask Google Drive to delete the clip.'}{' '}
                  Files may remain in Drive.
                </>
              )}
            </span>
          }
          confirmLabel={
            confirmDelete.status === 'failed' ? 'Remove' : 'Delete clip'
          }
          cancelLabel={removingClip ? 'Close' : 'Cancel'}
          showConfirm={!removingClip}
          onConfirm={() => void removeRecording(confirmDelete)}
          onCancel={() => setConfirmDelete(null)}
        />
      )}

      {shareTarget && (
        <ShareClipDialog
          recordingId={shareTarget.id}
          cameraName={shareTarget.cameraName}
          onClose={() => setShareTarget(null)}
        />
      )}
    </div>
  );
}
