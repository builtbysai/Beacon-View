import { useEffect, useMemo, useRef, useState } from 'react';

import { request } from './api';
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
  if (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)
  ) {
    const timestamp = Date.parse(value);
    if (Number.isFinite(timestamp)) {
      const createdAt = new Date(timestamp).toISOString();
      if (createdAt.slice(0, 19) === value.slice(0, 19))
        return { createdAt, timestamp };
    }
  }
  return { createdAt: null, timestamp: null };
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

  function saveBookmarks(next: string[]) {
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
    if (bookmarks.includes(id))
      saveBookmarks(bookmarks.filter((item) => item !== id));
    else if (bookmarks.length >= 500)
      setBookmarkNotice('Remove a star before adding another (500 maximum).');
    else saveBookmarks([...bookmarks, id]);
  }
  const [cameraFilter, setCameraFilter] = useState('all');
  const [timeFilter, setTimeFilter] = useState('all');
  const abortRef = useRef<AbortController | null>(null);
  const urlRef = useRef<string | null>(null);
  // A disabled Play button loses focus before the dialog mounts.
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const highlightRef = useRef<HTMLLIElement | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);

  async function refresh(append = false) {
    setError('');
    setListError(false);
    if (append) setLoadingMore(true);
    else setRefreshing(true);
    try {
      const next = append ? cursor : null;
      const result = await request<{
        recordings: (Omit<RecordingSummary, 'timestamp' | 'createdAt'> & {
          createdAt?: unknown;
        })[];
        nextCursor: string | null;
      }>(`/api/recordings${next ? `?cursor=${encodeURIComponent(next)}` : ''}`);
      if (!Array.isArray(result.recordings))
        throw new Error('Invalid recording list');
      if (
        !append &&
        playback &&
        !result.recordings.some(
          (item) => item.id === playback.clip.id && item.status === 'available',
        )
      )
        closePlayback();
      const page = result.recordings.map((clip) => ({
        ...clip,
        ...clipDate(clip.createdAt),
      }));
      setRecordings((current) =>
        append ? [...(current ?? []), ...page] : page,
      );
      setCursor(result.nextCursor ?? null);
      // Once the whole list is loaded, forget bookmarks for clips that no
      // longer exist (expired or deleted elsewhere) so they cannot pile up.
      // An empty list is left alone: it may only mean access changed.
      if (!result.nextCursor && result.recordings.length > 0) {
        const present = new Set(
          (append
            ? [...(recordings ?? []), ...result.recordings]
            : result.recordings
          ).map((item) => item.id),
        );
        const kept = bookmarks.filter((id) => present.has(id));
        if (kept.length !== bookmarks.length) saveBookmarks(kept);
      }
    } catch {
      setError('Your clips couldn’t be loaded. Try again.');
      setListError(true);
      setRecordings((current) => current ?? []);
    } finally {
      if (append) setLoadingMore(false);
      else setRefreshing(false);
    }
  }

  useEffect(() => {
    void refresh(false);
  }, []);

  useEffect(() => {
    if (!playback && !shareTarget && !busyId && triggerRef.current) {
      const trigger = triggerRef.current;
      triggerRef.current = null;
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
    }
  }, [playback, shareTarget, busyId]);

  function closePlayback() {
    abortRef.current?.abort();
    abortRef.current = null;
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    setPlayback(null);
    setBusyId(null);
  }

  async function play(recording: RecordingSummary) {
    closePlayback();
    const controller = new AbortController();
    abortRef.current = controller;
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
    setConfirmDelete(null);
    setBusyId(recording.id);
    setError('');
    try {
      await request(`/api/recordings/${recording.id}`, { method: 'DELETE' });
      setRecordings((current) =>
        (current ?? []).filter((item) => item.id !== recording.id),
      );
      if (playback?.clip.id === recording.id) closePlayback();
      if (bookmarks.includes(recording.id))
        saveBookmarks(bookmarks.filter((id) => id !== recording.id));
    } catch (caught) {
      setError(
        friendlyError(caught, 'The clip couldn’t be deleted. Try again.'),
      );
    } finally {
      setBusyId(null);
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

  // A clip opened from Activity's "View clip" gets played automatically
  // and scrolled into view; anything else about the highlight (e.g. it no
  // longer exists) is silently a no-op rather than an error state.
  useEffect(() => {
    if (!focusRecordingId || !recordings) return;
    const target = recordings.find((r) => r.id === focusRecordingId);
    highlightRef.current?.scrollIntoView({ block: 'center' });
    if (target && target.status === 'available') void play(target);
    onFocusHandled?.();
  }, [focusRecordingId, recordings]);

  const hasClips = Boolean(recordings?.length || cursor);
  const hasFilters =
    bookmarkedOnly ||
    cameraFilter !== 'all' ||
    timeFilter !== 'all' ||
    Boolean(search.trim());
  const clearFilters = () => {
    setBookmarkedOnly(false);
    setCameraFilter('all');
    setTimeFilter('all');
    setSearch('');
  };

  return (
    <div className="clips-container">
      {hasClips && (
        <>
          <div className="clips-toolbar" role="group" aria-label="Clip filters">
            <label className="events-search">
              <span className="icon-wrapper">
                <Icon name="search" />
              </span>
              <input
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
              title="Refresh"
              disabled={refreshing || loadingMore}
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
              disabled={refreshing || loadingMore}
              onClick={() => void refresh(false)}
            >
              Retry
            </button>
          )}
        </div>
      )}

      {recordings === null || (!hasClips && refreshing) ? (
        <p className="clips-context" role="status">
          Loading clips…
        </p>
      ) : !hasClips && error ? null : filtered.length === 0 ? (
        <div className="clips-empty">
          <Icon name={hasClips && bookmarkedOnly ? 'star' : 'film'} />
          <h3>
            {!hasClips
              ? 'No recorded clips yet.'
              : bookmarkedOnly &&
                  !search.trim() &&
                  cameraFilter === 'all' &&
                  timeFilter === 'all'
                ? 'No starred clips'
                : 'No matching clips'}
          </h3>
          <p>
            {!hasClips
              ? 'Record from a camera to see clips here.'
              : bookmarkedOnly &&
                  !search.trim() &&
                  cameraFilter === 'all' &&
                  timeFilter === 'all'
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
                  disabled={refreshing || loadingMore}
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
                const isHighlighted = recording.id === focusRecordingId;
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
                      disabled={busyId !== null}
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
                            {busyId === recording.id &&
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
                              onClick={() => void removeRecording(recording)}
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

      {cursor && (
        <div className="events-bottom">
          {hasFilters && (
            <p className="clips-context">Filters only include loaded clips.</p>
          )}
          <button
            className="btn secondary"
            onClick={() => void refresh(true)}
            disabled={loadingMore || refreshing}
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
                  onClick={() => void play(playback.clip)}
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
      {confirmDelete && (
        <ConfirmDialog
          title="Delete this clip?"
          description="This permanently deletes the recorded clip from your Google Drive. This action can't be undone."
          confirmLabel="Delete clip"
          busy={busyId === confirmDelete.id}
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
