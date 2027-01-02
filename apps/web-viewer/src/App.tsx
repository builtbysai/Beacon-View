import { Walkthrough } from './Walkthrough';
import { isBusy } from './busy';
import { PublicDownloads } from './PublicFrame';
import { AppDownloads } from './AppDownloads';
import { pendingScan } from './claim-intent';
import './App.css';
import { AddDevicePage } from './AddDevicePage';
import { cameraReload } from './camera-reload';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useLayoutEffect,
} from 'react';
import type { FormEvent } from 'react';
import { ApiError, csrfToken, request, SESSION_ENDED_EVENT } from './api';
import { friendlyError } from './friendly-errors';
import { alertDestination, resolveAlert, takeAlertId } from './alert-link';
import { useDriveRecording } from './drive-recording';
import { wallStorageKey } from './wall-layouts';
import {
  LivePlayerProvider,
  LivePlayerSlot,
  useStopLivePlayer,
} from './LivePlayerHost';
import { DriveExpiredNotice } from './DriveExpiredNotice';
import { ErrorNotice } from './ErrorNotice';
import { nextPairingState } from './lifecycle';
import { cameraStatus, needsAttention } from './camera-status';
import type { PairingLifecycle } from './lifecycle';
import { CameraTile } from './CameraTile';
import { CameraSettings } from './CameraSettings';
import { ModalDialog } from './ModalDialog';
import { ConfirmDialog } from './ConfirmDialog';
import {
  answeringInvitation,
  pendingNotice,
  type InvitationDetails,
} from './email-links';
import { InvitationFacts } from './InvitationFacts';
import { ReauthenticationDialog } from './ReauthenticationDialog';
import { EventsViewSwitch, type EventsView } from './EventsViewSwitch';
import { syncAndroidAlerts } from './android-push';
import { isAndroidApp } from './android-shell';
import { AuthScreen } from './AuthScreen';
import { signInWithPasskey, passkeyError } from './passkeys';
import { SplashScreen } from './SplashScreen';
import { Brand, Icon } from './Icon';
import { Sidebar, SidebarProvider, SidebarTrigger } from './Sidebar';
import { PendingDeviceRow } from './PendingDeviceRow';
import { takePendingUseCase } from './pending-use-case';
import { type DesktopAlert, desktopBridge } from './desktop-shell';
import { PairingDialog } from './PairingDialog';
import { HouseholdModeBar } from './HouseholdModeSettings';
import { announceModeChange } from './household-mode';
import { reportTrayCameras, trayCameras } from './desktop-tray';
import {
  DesktopAuthReturnPage,
  PairLinkPage,
  PublicTrustPage,
} from './PublicPages';
import { groupCamerasByDevice, reconcileLiveCamera } from './camera-selection';
import {
  validatedHouseholdSession,
  type Camera,
  type Device,
  type HouseholdSession,
  type User,
} from './domain';
import {
  currentOffset,
  goBack,
  pushRoute,
  replaceRoute,
  rememberOffset,
  scrollHostFor,
  restoreOffset,
} from './history-nav';
import {
  contentWidthClass,
  cameraIdFromPath,
  deviceSettingsIdFromPath,
  legacyDeviceIdFromPath,
  navigationIcons,
  pageFromPath,
  pageLabels,
  pagePaths,
  pagesWithAddCamera,
  type Page,
} from './app-navigation';
import {
  useHouseholdEvents,
  type HouseholdEvent,
} from './use-household-events';
import { disableWebNotifications } from './NotificationSettings';
import { useVisiblePolling } from './use-visible-polling';
import { FavoritesEditor } from './FavoritesEditor';
import { LatestActivityPreview } from './LatestActivityPreview';
import { loadFavoriteDeviceIds, saveFavoriteDeviceIds } from './favorites';
import {
  isBackendCapabilities,
  type BackendCapabilities,
} from './capabilities';
import { isLocalBrowserCamera } from './browser-camera-local';
import { lazyPage } from './lazy-page';

const FavoriteCameraCard = lazyPage(() =>
  import('./FavoriteCameraCard').then((module) => ({
    default: module.FavoriteCameraCard,
  })),
);
const CameraWall = lazyPage(() =>
  import('./CameraWall').then((module) => ({ default: module.CameraWall })),
);
const RecordingLibrary = lazyPage(() =>
  import('./RecordingLibrary').then((module) => ({
    default: module.RecordingLibrary,
  })),
);
const MotionEventList = lazyPage(() =>
  import('./MotionEventList').then((module) => ({
    default: module.MotionEventList,
  })),
);

const BrowserCameraMode = lazyPage(() =>
  import('./BrowserCameraMode').then((module) => ({
    default: module.BrowserCameraMode,
  })),
);
const ContactPage = lazyPage(() =>
  import('./ContactPage').then((module) => ({ default: module.ContactPage })),
);
const Diagnostics = lazyPage(() =>
  import('./Diagnostics').then((module) => ({ default: module.Diagnostics })),
);
const GuestViewPage = lazyPage(() =>
  import('./GuestViewPage').then((module) => ({
    default: module.GuestViewPage,
  })),
);
const SharedRecordingPage = lazyPage(() =>
  import('./SharedRecordingPage').then((module) => ({
    default: module.SharedRecordingPage,
  })),
);
const ResetPasswordPage = lazyPage(() =>
  import('./ResetPasswordPage').then((module) => ({
    default: module.ResetPasswordPage,
  })),
);
const InvitationAnswerPage = lazyPage(() =>
  import('./InvitationAnswerPage').then((module) => ({
    default: module.InvitationAnswerPage,
  })),
);
const NoticePage = lazyPage(() =>
  import('./NoticePage').then((module) => ({ default: module.NoticePage })),
);
const VerifyEmailPage = lazyPage(() =>
  import('./VerifyEmailPage').then((module) => ({
    default: module.VerifyEmailPage,
  })),
);
const SettingsPage = lazyPage(() =>
  import('./SettingsPage').then((module) => ({ default: module.SettingsPage })),
);
const CameraBrowser = lazyPage(() =>
  import('./CameraBrowser').then((module) => ({
    default: module.CameraBrowser,
  })),
);

const SPLASH_SEEN_KEY = 'beacon.splash.seen.v1';

/** The app, with the live player hosted above its pages so a floating
 * picture-in-picture window can outlive the live page (ADR 0091). */
export function App() {
  return (
    <LivePlayerProvider>
      <AppShell />
    </LivePlayerProvider>
  );
}

function AppShell() {
  const directCamera = cameraIdFromPath() !== null;
  const [user, setUser] = useState<User | null>(null);
  const [household, setHousehold] = useState<HouseholdSession | null>(null);
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(true);
  const [splashSeen, setSplashSeen] = useState(() => {
    // The Android app opens straight to sign-in: the person already has the app, so the marketing page is skipped.
    if (isAndroidApp() || window.location.pathname === '/sign-in') return true;
    // A deliberate click on the public brand link opens the landing page,
    // independently of the previously seen preference. Never override a scan.
    if (
      window.location.pathname === '/' &&
      new URLSearchParams(window.location.search).get('landing') === '1' &&
      !pendingScan()
    )
      return false;
    try {
      return localStorage.getItem(SPLASH_SEEN_KEY) === 'true';
    } catch {
      return true;
    }
  });
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [authNotice, setAuthNotice] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [error, setError] = useState('');
  // Beacon couldn't be reached while opening (not the same as signed out).
  const [startupError, setStartupError] = useState('');
  // The camera list failed to load: say so (with Retry) instead of showing
  // "Add your first device" as if there were none.
  const [camerasError, setCamerasError] = useState('');
  const [startupAttempt, setStartupAttempt] = useState(0);
  const [pendingConfirmBusy, setPendingConfirmBusy] = useState(false);
  const [reauthenticationOpen, setReauthenticationOpen] = useState<
    (() => void) | null
  >(null);
  const [deleting, setDeleting] = useState(false);
  const deletionBusy = useRef(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);
  const [page, setPage] = useState<Page | null>(() =>
    ['/', '/camera-mode'].includes(window.location.pathname) && pendingScan()
      ? 'camera mode'
      : pageFromPath(),
  );
  // Which Settings tab is showing, mirrored in the URL (?section=...) so
  // browser back/forward steps through them and a link into a specific
  // section (e.g. "Connect Drive" from the live view) always lands there.
  const [settingsSection, setSettingsSection] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('section'),
  );
  const [pairingOpen, setPairingOpen] = useState(false);
  const [pairingCode, setPairingCode] = useState('');
  const [pairingExpiresAt, setPairingExpiresAt] = useState(0);
  const pairingGeneration = useRef(0);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingState, setPairingState] = useState<PairingLifecycle>('pending');
  const [browserCameraActive, setBrowserCameraActive] = useState(
    () => cameraReload(false) !== null,
  );
  const [selectedCamera, setSelectedCamera] = useState<Camera | null>(null);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(
    deviceSettingsIdFromPath,
  );
  const [highlightedCameraId, setHighlightedCameraId] = useState<string | null>(
    null,
  );
  const [activityNotice, setActivityNotice] = useState('');
  // A household invitation whose link was opened and that waits for an answer.
  const [invitation, setInvitation] = useState<string | null>(null);
  const [invitationDetails, setInvitationDetails] =
    useState<InvitationDetails | null>(null);
  const [invitationPreview, setInvitationPreview] = useState<
    'checking' | 'ready' | 'unavailable' | 'retry' | 'wrong-account'
  >('checking');
  const [invitationAttempt, setInvitationAttempt] = useState(0);
  // "This wasn't me" in an email: shown once signed in.
  const [noticeId, setNoticeId] = useState(pendingNotice);
  const [motionEventRevision, setMotionEventRevision] = useState(0);
  const [motionClearRevision, setMotionClearRevision] = useState(0);
  const [eventsView, setEventsView] = useState<EventsView>(() =>
    new URLSearchParams(window.location.search).get('view') === 'clips'
      ? 'clips'
      : 'activity',
  );
  function changeEventsView(next: EventsView) {
    if (next === eventsView) return;
    pushRoute(next === 'clips' ? '/events?view=clips' : '/events');
    setEventsView(next);
  }
  const [focusRecordingId, setFocusRecordingId] = useState<string | null>(null);
  const [focusMotionEventId, setFocusMotionEventId] = useState<string | null>(
    null,
  );
  const [membershipRevision, setMembershipRevision] = useState(0);
  const [capabilities, setCapabilities] = useState<BackendCapabilities | null>(
    null,
  );
  // `null` means "no saved preference yet" -- Home falls back to a default
  // selection rather than showing zero favorites. See favorites.ts.
  const [favoriteDeviceIds, setFavoriteDeviceIds] = useState<string[] | null>(
    null,
  );
  const [favoritesEditorOpen, setFavoritesEditorOpen] = useState(false);
  const returnPage = useRef<Page>('cameras');
  const reconnectDeviceId = useRef<string | null>(null);
  const [ordinaryEntry] = useState(
    () =>
      ['/', '/sign-in'].includes(location.pathname) &&
      (!location.search || location.search === '?landing=1') &&
      !location.hash &&
      !pendingScan(),
  );
  const [replay, setReplay] = useState('');
  const scope = JSON.stringify([user?.id, household?.id, household?.role]);
  // Restricted inventory changes trigger a fresh history request. The API
  // decides which historical cameras are still readable.
  const activityScope = JSON.stringify([
    scope,
    membershipRevision,
    household?.role === 'viewer' || household?.role === 'guest'
      ? cameras.map((camera) => camera.id).sort()
      : null,
  ]);
  // Only the first authenticated workspace may start automatically.
  const firstScope = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!loading && user && household) firstScope.current ??= scope;
  }, [loading, user, household, scope]);
  const pageHeading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (
      !user ||
      loading ||
      selectedCamera ||
      selectedDeviceId ||
      browserCameraActive
    )
      return;
    const host = document.getElementById('main-content');
    if (!host) return;
    // A newly requested settings section owns its anchor jump. Resetting to
    // zero here competes with that jump; restored history positions still win.
    const offset = currentOffset();
    let pending = offset > 0;
    const restore =
      page === 'settings' && settingsSection && offset === 0
        ? () => {}
        : restoreOffset(host, offset, () => {
            pending = false;
          });
    const previousMode = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    const target =
      scrollHostFor(host) === document.scrollingElement ? document : host;
    // Browser Back bypasses pushRoute. Save settled scrolling for Forward.
    // A temporarily short page can emit scrollend at its clamped maximum.
    let saveTimer: number | undefined;
    const save = () => {
      window.clearTimeout(saveTimer);
      if (!pending) rememberOffset();
    };
    // Older browser/WebView versions do not reliably dispatch scrollend.
    // Debounce ordinary scroll events rather than writing history each frame.
    const scheduleSave = () => {
      window.clearTimeout(saveTimer);
      if (!pending) saveTimer = window.setTimeout(save, 160);
    };
    target.addEventListener('scroll', scheduleSave, { passive: true });
    target.addEventListener('scrollend', save);
    window.addEventListener('pagehide', save);
    return () => {
      restore();
      window.clearTimeout(saveTimer);
      target.removeEventListener('scroll', scheduleSave);
      target.removeEventListener('scrollend', save);
      window.history.scrollRestoration = previousMode;
      window.removeEventListener('pagehide', save);
    };
  }, [
    page,
    user?.id,
    loading,
    selectedCamera?.id,
    selectedDeviceId,
    browserCameraActive,
    eventsView,
    settingsSection,
  ]);
  const priorPage = useRef(page);

  useEffect(() => {
    document.title = `${page ? pageLabels[page] : 'Page unavailable'} · Beacon`;
    if (priorPage.current !== page)
      pageHeading.current?.focus({ preventScroll: true });
    priorPage.current = page;
  }, [page]);

  useEffect(() => {
    if (household) setFavoriteDeviceIds(loadFavoriteDeviceIds(household.id));
  }, [household]);

  // Devices was removed as a user-facing destination; redirect a bookmarked
  // or shared /devices/:id link to its camera-centric equivalent instead of
  // breaking it.
  useEffect(() => {
    const legacyId = legacyDeviceIdFromPath();
    if (legacyId) {
      replaceRoute(`/cameras/${encodeURIComponent(legacyId)}/settings`);
    }
  }, []);

  const navigate = useCallback((next: Page, search?: string) => {
    pushRoute(`${pagePaths[next]}${search ?? ''}`);
    setError('');
    setPage(next);
    setSelectedDeviceId(null);
    setSelectedCamera(null);
    setBrowserCameraActive(false);
    setSettingsSection(new URLSearchParams(search).get('section'));
    if (next === 'events')
      setEventsView(
        new URLSearchParams(search).get('view') === 'clips'
          ? 'clips'
          : 'activity',
      );
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setError('');
      if (pageFromPath() === 'events')
        setEventsView(
          new URLSearchParams(window.location.search).get('view') === 'clips'
            ? 'clips'
            : 'activity',
        );
      const settingsId = deviceSettingsIdFromPath();
      const overlayState = window.history.state as {
        cameraSettingsBackgroundPage?: Page;
        cameraSettingsBackgroundCameraId?: string;
      } | null;
      setPage(
        settingsId
          ? (overlayState?.cameraSettingsBackgroundPage ?? 'cameras')
          : pageFromPath(),
      );
      setSelectedDeviceId(settingsId);
      const cameraId = settingsId
        ? overlayState?.cameraSettingsBackgroundCameraId
        : cameraIdFromPath();
      setSelectedCamera(
        cameraId
          ? (cameras.find((camera) => camera.id === cameraId) ?? null)
          : null,
      );
      setSettingsSection(
        new URLSearchParams(window.location.search).get('section'),
      );
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [cameras]);

  // A late inventory response must not restore cameras after sign-out.
  const stopLivePlayer = useStopLivePlayer();
  const sessionRevision = useRef(0);
  const inventoryRevision = useRef(0);
  const clearLocalSession = useCallback(
    (message = '') => {
      stopLivePlayer?.();
      ++sessionRevision.current;
      deletionBusy.current = false;
      setDeleting(false);
      setPendingConfirm(null);
      setReauthenticationOpen(null);
      ++inventoryRevision.current;
      setUser(null);
      setHousehold(null);
      setCameras([]);
      setDevices([]);
      setSelectedCamera(null);
      if (message) setError(message);
    },
    [stopLivePlayer],
  );

  const signedIn = user !== null;
  // The desktop tray lists the favorite cameras as shortcuts (ADR 0095).
  useEffect(() => {
    reportTrayCameras(
      signedIn
        ? trayCameras(groupCamerasByDevice(cameras), favoriteDeviceIds)
        : [],
    );
  }, [cameras, favoriteDeviceIds, signedIn]);
  useEffect(() => {
    if (!signedIn) return;
    const ended = () =>
      clearLocalSession('Your session ended. Sign in again to continue.');
    window.addEventListener(SESSION_ENDED_EVENT, ended);
    return () => window.removeEventListener(SESSION_ENDED_EVENT, ended);
  }, [clearLocalSession, signedIn]);

  // The activation route acknowledges dispatch, not capture. Ignore a
  // previous source's presence while the requested producer is starting.
  const requestedSource = useRef<{ id: string; until: number } | null>(null);
  const loadCameras = useCallback(async (shouldApply?: () => boolean) => {
    const session = sessionRevision.current;
    const revision = ++inventoryRevision.current;
    const [cameraResult, deviceResult] = await Promise.all([
      request<{ cameras: Camera[] }>('/api/cameras'),
      request<{ devices: Device[] }>('/api/devices'),
    ]);
    if (session !== sessionRevision.current || (shouldApply && !shouldApply()))
      return [];
    // A newer event/manual refresh can arrive while a foreground request is pending.
    if (revision !== inventoryRevision.current) return cameraResult.cameras;
    setCameras(cameraResult.cameras);
    setDevices(deviceResult.devices);
    setCamerasError('');
    const routeId = cameraIdFromPath();
    if (routeId) {
      setSelectedCamera((current) => {
        const routeCamera = cameraResult.cameras.find(
          (camera) => camera.id === routeId,
        );
        const pending = requestedSource.current;
        if (
          pending &&
          routeCamera?.id === pending.id &&
          Date.now() < pending.until
        )
          return routeCamera;
        const next = current
          ? reconcileLiveCamera(current, cameraResult.cameras)
          : (routeCamera ?? null);
        if (next && next.id !== routeId) {
          replaceRoute(`/cameras/${encodeURIComponent(next.id)}`);
        }
        return next;
      });
    }
    return cameraResult.cameras;
  }, []);

  // Tapping an alert (ADR 0090) opens the camera it was about, or Activity
  // when there is none. Waits for sign-in, so signing in first still works.
  const alertHandled = useRef(false);
  useEffect(() => {
    if (!user || alertHandled.current) return;
    alertHandled.current = true;
    const eventId = takeAlertId();
    if (!eventId) return;
    void (async () => {
      const target = await resolveAlert(eventId);
      const list = await loadCameras().catch(() => [] as Camera[]);
      const destination = alertDestination(
        target,
        list.map((camera) => camera.id),
      );
      if (destination === 'activity') {
        navigate('events');
        return;
      }
      const camera = list.find((item) => item.id === destination.cameraId);
      if (camera) openCamera(camera);
    })();
    // openCamera and navigate only touch state setters and history.
  }, [user]);

  // In the Android app, Firebase may have handed out a new alert token since the last time this session registered
  // one; register it so phone alerts keep arriving.
  useEffect(() => {
    if (user && isAndroidApp()) void syncAndroidAlerts().catch(() => undefined);
  }, [user]);

  // A household invitation link (/join?token=...) can be opened signed out,
  // so it can't accept on the spot the way pasting a code into Settings
  // does. Stash the token and fall through to the normal sign-in/register
  // flow below; a separate effect applies it once a session exists, whether
  // that's immediately (already signed in) or after registering.
  useEffect(() => {
    if (window.location.pathname !== '/join' || answeringInvitation()) return;
    const token = new URLSearchParams(window.location.search).get('token');
    if (token) {
      try {
        window.sessionStorage.setItem('beacon_pending_invite', token);
      } catch {
        /* Invitation still works by pasting the code manually. */
      }
    }
    replaceRoute('/');
  }, []);

  useEffect(() => {
    if (
      window.location.pathname === '/trust' ||
      window.location.pathname === '/pair' ||
      window.location.pathname === '/auth/desktop/complete' ||
      window.location.pathname === '/account/verify-email' ||
      window.location.pathname === '/account/reset-password' ||
      answeringInvitation() ||
      window.location.pathname.startsWith('/g/') ||
      window.location.pathname.startsWith('/shared/')
    )
      return;
    void request<{ household: HouseholdSession; user: User }>('/api/auth/me')
      .then(async (result) => {
        // Signed in: a camera list that fails to load is reported in the
        // workspace, never shown as being signed out.
        await loadCameras().then(
          () => setCamerasError(''),
          (caught: unknown) =>
            setCamerasError(
              `Your cameras couldn’t be loaded. ${friendlyError(caught, 'Try again.')}`,
            ),
        );
        setStartupError('');
        setUser(result.user);
        setHousehold(validatedHouseholdSession(result.household));
      })
      .catch((caught: unknown) => {
        setUser(null);
        setHousehold(null);
        // Only "not signed in" leads to the sign-in screen; an outage or a
        // dropped connection gets an explanation and a retry instead.
        if (!(caught instanceof ApiError && caught.status === 401))
          setStartupError(
            friendlyError(caught, 'Beacon couldn’t be opened. Try again.'),
          );
      })
      .finally(() => setLoading(false));
  }, [loadCameras, startupAttempt]);

  const retryCameras = useCallback(() => {
    void loadCameras().then(
      () => setCamerasError(''),
      (caught: unknown) =>
        setCamerasError(
          `Your cameras still couldn’t be loaded. ${friendlyError(caught, 'Try again.')}`,
        ),
    );
  }, [loadCameras]);

  const retryStartup = useCallback(() => {
    setStartupError('');
    setLoading(true);
    setStartupAttempt((attempt) => attempt + 1);
  }, []);

  // Coming back online retries a start that failed for lack of a network.
  useEffect(() => {
    if (!startupError) return;
    window.addEventListener('online', retryStartup);
    return () => window.removeEventListener('online', retryStartup);
  }, [retryStartup, startupError]);

  useEffect(() => {
    if (loading || capabilities || (user && page !== 'settings')) return;
    void request<unknown>('/api/capabilities')
      .then((result) => {
        if (isBackendCapabilities(result)) setCapabilities(result);
      })
      .catch(() => setCapabilities(null));
  }, [capabilities, loading, page, user]);

  // Account state and camera presence can change while the tab is in the
  // background. The management event socket can look connected after sleep
  // even if it missed events. Check the session first, then refresh its lists.
  const foregroundUserId = user?.id;
  const foregroundHouseholdId = household?.id;
  const foregroundRole = household?.role;
  const applyRefreshedSession = useCallback(
    (result: { household: HouseholdSession; user: User }) => {
      const next = validatedHouseholdSession(result.household);
      if (
        !next ||
        result.user.id !== foregroundUserId ||
        next.id !== foregroundHouseholdId ||
        next.role !== foregroundRole
      ) {
        // Never show the old household's thumbnails, controls or inventory
        // while a different identity or authorization scope loads.
        clearLocalSession();
        if (next) retryStartup();
        else {
          setUser(result.user);
          setHousehold(null);
        }
        return null;
      }
      setUser(result.user);
      setHousehold(next);
      return next;
    },
    [
      foregroundUserId,
      foregroundHouseholdId,
      foregroundRole,
      clearLocalSession,
      retryStartup,
    ],
  );
  useEffect(() => {
    if (!foregroundUserId) return;
    let cancelled = false;
    let inFlight = false;
    let lastStartedAt = -Infinity;
    const session = sessionRevision.current;
    const current = () => !cancelled && session === sessionRevision.current;
    async function resync() {
      if (
        document.visibilityState !== 'visible' ||
        inFlight ||
        Date.now() - lastStartedAt < 250
      )
        return;
      inFlight = true;
      lastStartedAt = Date.now();
      try {
        const result = await request<{
          household: HouseholdSession;
          user: User;
        }>('/api/auth/me');
        if (!current()) return;
        const next = applyRefreshedSession(result);
        if (!next) return;
        // Viewer and guest visibility polling already refreshes inventory.
        if (next.role === 'owner' || next.role === 'admin')
          await loadCameras(current);
      } catch {
        // Keep the existing list on a transient failure; retry on the next
        // focus/visibility event or household socket refresh.
      } finally {
        inFlight = false;
      }
    }
    const onForeground = () => void resync();
    document.addEventListener('visibilitychange', onForeground);
    window.addEventListener('focus', onForeground);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onForeground);
      window.removeEventListener('focus', onForeground);
    };
  }, [foregroundUserId, applyRefreshedSession, loadCameras]);

  // Only the household owner records. Drive readiness is tracked while a
  // record control can be on screen (a live view or Camera Mode), so it
  // shows a working record button, or "Connect/Reconnect Google Drive"
  // that fixes things in place -- never a dead-end error after recording.
  const drive = useDriveRecording(
    household?.role === 'owner',
    selectedCamera !== null || browserCameraActive ? 0 : 2_500,
  );
  // The reconnect reminder can be put away for this visit; it returns on the next one (ADR 0116).
  const [driveReminderDismissed, setDriveReminderDismissed] = useState(false);

  // Applies a /join link's stashed token once a session exists -- either
  // immediately (already signed in) or right after this same load's sign-in/
  // register completes, since authenticate() below also triggers a re-render
  // with a non-null user. Opening the link only asks; joining takes a press.
  useEffect(() => {
    if (!user) return;
    let token: string | null;
    try {
      token = window.sessionStorage.getItem('beacon_pending_invite');
    } catch {
      return;
    }
    if (!token) return;
    try {
      window.sessionStorage.removeItem('beacon_pending_invite');
    } catch {
      /* Not essential; a stale entry just gets overwritten by the next join link. */
    }
    setInvitationPreview('checking');
    setInvitationDetails(null);
    setInvitation(token);
  }, [user]);

  useEffect(() => {
    if (!invitation || !user?.email) return;
    let cancelled = false;
    setInvitationPreview('checking');
    setInvitationDetails(null);
    void request<InvitationDetails>('/api/household/invitations/preview', {
      body: JSON.stringify({ token: invitation }),
      method: 'POST',
    })
      .then((details) => {
        if (cancelled) return;
        if (
          !details ||
          typeof details.invitedEmail !== 'string' ||
          typeof details.invitedBy !== 'string' ||
          typeof details.access !== 'string' ||
          typeof details.expiresAt !== 'string' ||
          !(Date.parse(details.expiresAt) > Date.now())
        ) {
          setInvitationPreview('unavailable');
          return;
        }
        if (
          details.invitedEmail.trim().toLowerCase() !==
          user.email.trim().toLowerCase()
        ) {
          setInvitationPreview('wrong-account');
          return;
        }
        setInvitationDetails(details);
        setInvitationPreview('ready');
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setInvitationPreview(
          error instanceof ApiError &&
            [400, 403, 404, 410].includes(error.status)
            ? 'unavailable'
            : 'retry',
        );
      });
    return () => {
      cancelled = true;
    };
  }, [invitation, user?.email, invitationAttempt]);

  function joinHousehold(token: string) {
    if (
      invitationPreview !== 'ready' ||
      !invitationDetails ||
      invitation !== token
    )
      return;
    if (
      invitationDetails.invitedEmail.trim().toLowerCase() !==
      user?.email.trim().toLowerCase()
    ) {
      setInvitationPreview('wrong-account');
      return;
    }
    if (!(Date.parse(invitationDetails.expiresAt) > Date.now())) {
      setInvitationPreview('unavailable');
      return;
    }
    setInvitation(null);
    void request<{ householdId: string }>('/api/household/invitations/accept', {
      body: JSON.stringify({ token }),
      method: 'POST',
    })
      .then((accepted) =>
        request('/api/account/household', {
          body: JSON.stringify({ householdId: accepted.householdId }),
          method: 'PUT',
        }),
      )
      .then(() =>
        request<{ household: HouseholdSession; user: User }>('/api/auth/me'),
      )
      .then(async (result) => {
        await loadCameras();
        setUser(result.user);
        setHousehold(validatedHouseholdSession(result.household));
        setActivityNotice('You joined the household.');
        window.setTimeout(() => setActivityNotice(''), 6_000);
      })
      .catch((caught) => {
        setActivityNotice(
          friendlyError(
            caught,
            'That invitation couldn’t be accepted. Ask for a new one.',
          ),
        );
        window.setTimeout(() => setActivityNotice(''), 6_000);
      });
  }

  const handleHouseholdEvent = useCallback(
    (message: HouseholdEvent) => {
      if (message.type === 'notification') {
        // Only the desktop app subscribes to this channel; it validates the
        // alert again before showing an OS notification.
        desktopBridge()?.showAlert?.({
          category: message.category as DesktopAlert['category'],
          eventId: message.eventId ?? '',
          route: message.route as DesktopAlert['route'],
        });
        return;
      }
      if (
        message.type === 'camera-paired' ||
        message.type === 'camera-presence-changed' ||
        message.type === 'device-credential-revoked' ||
        message.type === 'device-management-changed'
      ) {
        // A computer set up from "Set up a computer" gets the use case the
        // owner picked there (ADR 0084).
        const pendingUseCase =
          message.type === 'camera-paired' && message.cameraId
            ? takePendingUseCase()
            : null;
        const applied =
          pendingUseCase && pendingUseCase !== 'general' && message.cameraId
            ? request(
                `/api/cameras/${encodeURIComponent(message.cameraId)}/use-case`,
                {
                  body: JSON.stringify({ useCase: pendingUseCase }),
                  method: 'PUT',
                },
              ).catch(() => undefined)
            : Promise.resolve();
        void applied
          .then(() => loadCameras())
          .then(() => {
            if (message.type === 'camera-paired' && message.cameraId) {
              setActivityNotice('A new camera is connected and ready to use.');
              window.setTimeout(() => setActivityNotice(''), 6_000);
              setPairingState((state) => nextPairingState(state, 'completed'));
              setHighlightedCameraId(message.cameraId);
              window.setTimeout(() => setHighlightedCameraId(null), 5_000);
              window.setTimeout(() => {
                setPairingOpen(false);
                setPairingCode('');
                navigate('cameras');
              }, 900);
            }
          })
          .catch(() =>
            setError(
              'A camera changed, but the list couldn’t refresh. Reload to see it.',
            ),
          );
      }
      if (
        message.type === 'motion-event-created' ||
        message.type === 'motion-history-cleared'
      ) {
        setMotionEventRevision((revision) => revision + 1);
        if (message.type === 'motion-history-cleared') {
          setMotionClearRevision((revision) => revision + 1);
        }
      }
      if (
        message.type === 'camera-paired' ||
        message.type === 'device-credential-revoked' ||
        message.type === 'device-management-changed' ||
        message.type === 'household-membership-changed'
      ) {
        setMotionEventRevision((revision) => revision + 1);
      }
      if (message.type === 'household-mode-changed') announceModeChange();
      if (message.type === 'household-membership-changed') {
        setMembershipRevision((revision) => revision + 1);
      }
    },
    [loadCameras, navigate],
  );
  const handleSessionEnded = useCallback(
    () => clearLocalSession('You were signed out because this session ended.'),
    [clearLocalSession],
  );
  const handleRefreshNeeded = useCallback(() => {
    // On a household socket authorization refresh, validate identity and
    // scope before applying any inventory. Ignore a response after sign-out.
    const session = sessionRevision.current;
    const current = () => session === sessionRevision.current;
    setMotionEventRevision((revision) => revision + 1);
    setMembershipRevision((revision) => revision + 1);
    void request<{ household: HouseholdSession; user: User }>('/api/auth/me')
      .then(async (result) => {
        if (current() && applyRefreshedSession(result))
          await loadCameras(current);
      })
      .catch(() => undefined);
  }, [applyRefreshedSession, loadCameras]);
  useHouseholdEvents({
    enabled:
      user !== null &&
      (household?.role === 'owner' || household?.role === 'admin'),
    onEvent: handleHouseholdEvent,
    onRefreshNeeded: handleRefreshNeeded,
    onSessionEnded: handleSessionEnded,
  });
  // Viewers have no realtime channel (owners and admins do), so refresh their
  // cameras while the page is visible (V43).
  useVisiblePolling(
    () => void loadCameras().catch(() => undefined),
    20_000,
    user !== null &&
      (household?.role === 'viewer' || household?.role === 'guest'),
  );

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (authBusy) return;
    setAuthBusy(true);
    setError('');
    const form = new FormData(event.currentTarget);
    try {
      const login = await request<{
        email?: string;
        googleLinked?: boolean;
        user: User;
        verificationRequired?: boolean;
      }>(`/api/auth/${mode}`, {
        body: JSON.stringify({
          email: form.get('email'),
          password: form.get('password'),
        }),
        method: 'POST',
      });
      // With email set up, a new account must open the link we send before it
      // can sign in (V26): there is no session yet.
      if (login.verificationRequired) {
        setAuthNotice(
          `We sent a link to ${login.email ?? 'your email'}. Open it to finish creating your account, then sign in.`,
        );
        setMode('login');
        return;
      }
      setAuthNotice('');
      const result = await request<{
        household: HouseholdSession;
        user: User;
      }>('/api/auth/me');
      await loadCameras();
      setUser(result.user);
      setHousehold(validatedHouseholdSession(result.household));
      if (login.googleLinked) {
        setActivityNotice(
          'Signed in and linked your Google account -- sign in with either method from now on.',
        );
        window.setTimeout(() => setActivityNotice(''), 6_000);
      }
    } catch (caught) {
      setError(
        caught instanceof ApiError && caught.code === 'google_account_exists'
          ? "This email already has a Google account. Use “Continue with Google” above, then add a password from Settings once you're signed in."
          : friendlyError(
              caught,
              mode === 'login'
                ? 'Sign-in didn’t work. Try again.'
                : 'Your account couldn’t be created. Try again.',
            ),
      );
    } finally {
      setAuthBusy(false);
    }
  }

  async function authenticatePasskey() {
    if (authBusy) return;
    setAuthBusy(true);
    setError('');
    try {
      await signInWithPasskey();
      const result = await request<{ household: HouseholdSession; user: User }>(
        '/api/auth/me',
      );
      await loadCameras();
      setAuthNotice('');
      setUser(result.user);
      setHousehold(validatedHouseholdSession(result.household));
    } catch (caught) {
      setError(passkeyError(caught));
    } finally {
      setAuthBusy(false);
    }
  }

  async function logout() {
    try {
      await disableWebNotifications().catch(() => undefined);
      await request('/api/auth/logout', { method: 'POST' });
    } finally {
      clearLocalSession();
    }
    setPairingOpen(false);
  }

  function openPairing(deviceId?: string) {
    returnPage.current = page ?? 'cameras';
    reconnectDeviceId.current = deviceId ?? null;
    setPairingState('pending');
    setPairingCode('');
    setPairingOpen(true);
    void createPairingCode();
  }

  function cameraNeedsPairing(camera: Camera): boolean {
    const device = devices.find(
      (candidate) => candidate.id === camera.deviceId,
    );
    return Boolean(
      device &&
      device.platform === 'android' &&
      (device.revoked || !device.online),
    );
  }

  function cameraCanReconnect(camera: Camera): boolean {
    return (
      cameraNeedsPairing(camera) &&
      Boolean(
        devices.find((device) => device.id === camera.deviceId)?.canRemove,
      )
    );
  }

  async function createPairingCode() {
    const generation = ++pairingGeneration.current;
    setPairingCode('');
    setPairingExpiresAt(0);
    setError('');
    setPairingBusy(true);
    try {
      const path = reconnectDeviceId.current
        ? `/api/devices/${encodeURIComponent(reconnectDeviceId.current)}/pairing-code`
        : '/api/pairing-codes';
      const result = await request<{
        code: string;
        id?: string;
        expiresAt?: string;
      }>(path, {
        body: '{}',
        method: 'POST',
      });
      if (generation !== pairingGeneration.current) {
        if (result.id)
          void request('/api/pairing-codes/' + encodeURIComponent(result.id), {
            method: 'DELETE',
            keepalive: true,
          }).catch(() => undefined);
        return;
      }
      setPairingCode(result.code);
      setPairingExpiresAt(
        result.expiresAt ? Date.parse(result.expiresAt) : Date.now() + 600_000,
      );
      setPairingState((state) => nextPairingState(state, 'code-created'));
    } catch (caught) {
      if (generation !== pairingGeneration.current) return;
      setError(
        friendlyError(caught, 'A pairing code couldn’t be created. Try again.'),
      );
    } finally {
      if (generation === pairingGeneration.current) setPairingBusy(false);
    }
  }

  function cancelPairing() {
    pairingGeneration.current += 1;
    setPairingBusy(false);
    setPairingExpiresAt(0);
    setPairingState((state) => nextPairingState(state, 'cancelled'));
    setPairingOpen(false);
    setPairingCode('');
    reconnectDeviceId.current = null;
    navigate(returnPage.current);
  }

  async function renameDevice(device: Device, name: string) {
    if (!name || name === device.name) return;
    try {
      setError('');
      await request(`/api/devices/${device.id}`, {
        body: JSON.stringify({ name }),
        method: 'PATCH',
      });
      await loadCameras();
    } catch (caught) {
      setError(friendlyError(caught, 'The name couldn’t be saved. Try again.'));
    }
  }

  async function renameCamera(camera: Camera, name: string) {
    if (!name || name === camera.name) return;
    try {
      setError('');
      await request(`/api/cameras/${camera.id}`, {
        body: JSON.stringify({ name }),
        method: 'PATCH',
      });
      await loadCameras();
    } catch (caught) {
      setError(friendlyError(caught, 'The name couldn’t be saved. Try again.'));
    }
  }

  /** A grid tile represents the whole host device, so renaming it renames
   * the device (the user-facing camera's identity), not just whichever
   * source happens to be active right now. */
  function renameHostCamera(camera: Camera, name: string) {
    const device = devices.find((item) => item.id === camera.deviceId);
    if (device) void renameDevice(device, name);
  }

  function requestDeleteHostCamera(camera: Camera) {
    const device = devices.find((item) => item.id === camera.deviceId);
    if (device) requestDeleteDevice(device);
  }

  /** Switch which registered source is active for a device — the compact
   * flip control's action, and also reachable from Camera settings. */
  async function switchSource(camera: Camera) {
    try {
      setError('');
      await request(`/api/cameras/${camera.id}/activate`, {
        body: '{}',
        method: 'POST',
      });
      await loadCameras();
    } catch (caught) {
      setError(
        friendlyError(caught, 'The camera couldn’t be switched. Try again.'),
      );
    }
  }

  function requestDeleteCamera(camera: Camera) {
    const warning =
      camera.viewerCount > 0
        ? ` ${camera.viewerCount} active viewer session(s) will be terminated.`
        : '';
    setPendingConfirm({
      title: `Remove ${camera.name}?`,
      description: `This removes the camera from Beacon and disconnects its pairing.${warning} To use this device again, you'll need to pair it again.`,
      confirmLabel: 'Remove camera',
      onConfirm: () => {
        void (async () => {
          setPendingConfirmBusy(true);
          try {
            await deleteCamera(camera);
          } finally {
            setPendingConfirmBusy(false);
            setPendingConfirm(null);
          }
        })();
      },
    });
  }

  async function deleteCamera(camera: Camera) {
    try {
      setError('');
      await request(`/api/cameras/${camera.id}`, { method: 'DELETE' });
      await loadCameras();
    } catch (caught) {
      setError(
        friendlyError(caught, 'The camera couldn’t be removed. Try again.'),
      );
    }
  }

  function requestDeleteDevice(device: Device) {
    const viewerCount = cameras
      .filter((camera) => camera.deviceId === device.id)
      .reduce((total, camera) => total + camera.viewerCount, 0);
    const warning =
      viewerCount > 0
        ? ` ${viewerCount} active viewer session(s) will be terminated.`
        : '';
    setPendingConfirm({
      title: `Remove ${device.name}?`,
      description: `This removes the camera from Beacon and disconnects its pairing.${warning} To use this device again, you'll need to pair it again.`,
      confirmLabel: 'Remove camera',
      onConfirm: () => {
        void (async () => {
          setPendingConfirmBusy(true);
          try {
            await deleteDevice(device);
            // provide restrained success feedback (e.g. toast could be added here, but App.tsx might just clear modal)
          } finally {
            setPendingConfirmBusy(false);
            setPendingConfirm(null);
          }
        })();
      },
    });
  }

  async function deleteDevice(device: Device) {
    try {
      setError('');
      await request(`/api/devices/${device.id}`, { method: 'DELETE' });
      setSelectedDeviceId(null);
      setSelectedCamera(null);
      pushRoute('/cameras');
      setPage('cameras');
      await loadCameras();
    } catch (caught) {
      setError(
        friendlyError(caught, 'The device couldn’t be removed. Try again.'),
      );
    }
  }

  async function leaveCamera(camera: Camera) {
    try {
      setError('');
      await request(`/api/account/cameras/${camera.id}`, { method: 'DELETE' });
      await loadCameras();
    } catch (caught) {
      setError(
        friendlyError(
          caught,
          'This camera could not be removed from your view.',
        ),
      );
    }
  }

  function requestLeaveCamera(camera: Camera) {
    setPendingConfirm({
      title: `Leave ${camera.name}?`,
      description:
        'You will stop seeing this camera. It stays paired and visible to the rest of the household.',
      confirmLabel: 'Leave camera',
      onConfirm: () => {
        setPendingConfirm(null);
        void leaveCamera(camera);
      },
    });
  }

  /** A grid tile represents the whole host device, so leaving it leaves
   * every source on that device the viewer currently has access to, not
   * just whichever one happens to be active. */
  function requestLeaveHostCamera(camera: Camera) {
    const siblings = cameras.filter(
      (item) => item.deviceId === camera.deviceId && item.canLeave,
    );
    setPendingConfirm({
      title: `Leave ${camera.deviceName}?`,
      description:
        'You will stop seeing this camera. It stays paired and visible to the rest of the household.',
      confirmLabel: 'Leave camera',
      onConfirm: () => {
        setPendingConfirm(null);
        void Promise.all(siblings.map((item) => leaveCamera(item)));
      },
    });
  }

  function requestDeleteAccount() {
    if (!user || deletionBusy.current) return;
    const revision = sessionRevision.current;
    const csrf = csrfToken();
    setPendingConfirm({
      title: 'Delete your account?',
      description: `This permanently deletes the Beacon account for ${user.email} and any household you own. If cleanup fails, clips may remain in Google Drive. Check Drive for any remaining clips.`,
      confirmLabel: 'Delete account',
      onConfirm: () => void deleteAccount(revision, csrf),
    });
  }

  async function deleteAccount(revision: number, csrf: string, retry = false) {
    if (revision !== sessionRevision.current || deletionBusy.current) return;
    if (csrf !== csrfToken()) {
      clearLocalSession('Your session changed. Sign in again to continue.');
      return;
    }
    deletionBusy.current = true;
    setDeleting(true);
    setReauthenticationOpen(null);
    try {
      setError('');
      await request('/api/account', {
        body: JSON.stringify({ confirmation: 'DELETE' }),
        headers: { 'x-csrf-token': csrf },
        method: 'DELETE',
      });
      if (revision !== sessionRevision.current) return;
      // The deletion response normally clears its cookies. A different token
      // means another tab has signed in; do not unsubscribe that account.
      const currentCsrf = csrfToken();
      if (currentCsrf && currentCsrf !== csrf) {
        clearLocalSession('Your session changed. Sign in again to continue.');
        return;
      }
      await disableWebNotifications().catch(() => undefined);
      if (revision !== sessionRevision.current) return;
      setPairingOpen(false);
      clearLocalSession();
      pushRoute('/');
      setPage('dashboard');
    } catch (caught) {
      if (revision !== sessionRevision.current) return;
      deletionBusy.current = false;
      setDeleting(false);
      setPendingConfirm(null);
      if (
        !retry &&
        caught instanceof ApiError &&
        caught.status === 403 &&
        // The current API uses stable server error identifiers, not error codes.
        caught.serverMessage ===
          'Sign in again, then retry account deletion within 10 minutes'
      ) {
        setReauthenticationOpen(
          () => () => void deleteAccount(revision, csrf, true),
        );
        return;
      }
      setError(
        friendlyError(caught, 'Your account couldn’t be deleted. Try again.'),
      );
    }
  }

  async function setPrivacy(device: Device) {
    try {
      setError('');
      await request(`/api/devices/${device.id}/privacy`, {
        body: JSON.stringify({ enabled: !device.privacyMode }),
        method: 'PUT',
      });
      await loadCameras();
    } catch (caught) {
      setError(
        friendlyError(
          caught,
          'The camera couldn’t be paused or resumed. Try again.',
        ),
      );
    }
  }

  function openCameraSettings(deviceId: string) {
    setError('');
    pushRoute(`/cameras/${encodeURIComponent(deviceId)}/settings`);
    window.history.replaceState(
      {
        ...window.history.state,
        cameraSettingsBackgroundPage: page,
        cameraSettingsBackgroundCameraId: selectedCamera?.id,
      },
      '',
      window.location.href,
    );
    setSelectedDeviceId(deviceId);
  }

  function closeCameraSettings() {
    setSelectedDeviceId(null);
    goBack(() => {
      replaceRoute('/cameras');
      setPage('cameras');
      setSelectedCamera(null);
    });
  }

  function openCamera(camera: Camera) {
    requestedSource.current = null;
    pushRoute(`/cameras/${encodeURIComponent(camera.id)}`);
    setSelectedDeviceId(null);
    setSelectedCamera(camera);
  }

  /** `defaultIds` is the set Home is showing right now (its computed
   * fallback when nothing is saved yet, or the saved list once there is
   * one) -- toggling edits from what's actually on screen. */
  function toggleFavorite(deviceId: string, defaultIds: string[]) {
    if (!household) return;
    const base = favoriteDeviceIds ?? defaultIds;
    const next = base.includes(deviceId)
      ? base.filter((id) => id !== deviceId)
      : [...base, deviceId];
    saveFavoriteDeviceIds(household.id, next);
    setFavoriteDeviceIds(next);
  }

  if (!page)
    return (
      <main className="shell loading-shell startup-error">
        <Brand />
        <h1 ref={pageHeading} tabIndex={-1}>
          We couldn’t open this link
        </h1>
        <p role="alert">Check the link or go to Home.</p>
        <a className="primary" href="/" referrerPolicy="no-referrer">
          Go to Home
        </a>
      </main>
    );

  if (window.location.pathname.startsWith('/g/')) return <GuestViewPage />;
  if (window.location.pathname.startsWith('/shared/'))
    return <SharedRecordingPage />;
  if (window.location.pathname === '/camera-mode/setup')
    return (
      <BrowserCameraMode
        standalone
        onBack={() => window.location.assign('/')}
      />
    );
  if (window.location.pathname === '/pair') return <PairLinkPage />;
  if (window.location.pathname === '/auth/desktop/complete')
    return <DesktopAuthReturnPage />;
  if (answeringInvitation()) return <InvitationAnswerPage />;
  if (window.location.pathname === '/account/verify-email')
    return <VerifyEmailPage />;
  if (window.location.pathname === '/account/reset-password')
    return <ResetPasswordPage />;
  if (page === 'trust') {
    const fromSettings =
      Boolean(user) ||
      new URLSearchParams(window.location.search).get('from') === 'settings';
    return (
      <PublicTrustPage
        returnHref={fromSettings ? '/settings?section=privacy' : '/'}
        returnLabel={fromSettings ? 'Back to Settings' : 'Return to Beacon'}
      />
    );
  }
  if (page === 'contact')
    return <ContactPage available={capabilities?.contact !== false} />;
  if (page === 'account deletion')
    return (
      <ContactPage
        accountDeletion
        available={capabilities?.contact !== false}
      />
    );

  if (loading)
    return (
      <main className="shell loading-shell">
        <Brand />
        <p role="status">Opening your workspace…</p>
      </main>
    );

  // The public installer manifest is independent of the account API.
  if (!user && page === 'downloads') return <PublicDownloads />;

  if (startupError)
    return (
      <main className="shell loading-shell startup-error">
        <Brand />
        <p role="alert">{startupError}</p>
        <button className="primary" onClick={retryStartup} type="button">
          Try again
        </button>
      </main>
    );

  // Direct account and camera links go straight to sign-in.
  if (!user && !splashSeen && !noticeId && !directCamera)
    return (
      <SplashScreen
        onContinue={() => {
          try {
            localStorage.setItem(SPLASH_SEEN_KEY, 'true');
          } catch {
            /* Splash just reappears next visit if storage is unavailable. */
          }
          if (
            window.location.pathname === '/' &&
            new URLSearchParams(window.location.search).get('landing') === '1'
          ) {
            // Explicit landing visits should return to the regular sign-in URL
            // rather than showing the landing again after a refresh.
            replaceRoute('/sign-in');
          }
          setSplashSeen(true);
        }}
      />
    );

  if (!user)
    return (
      <AuthScreen
        mode={mode}
        busy={authBusy}
        error={error}
        notice={
          authNotice ||
          (noticeId
            ? 'Sign in to review this change.'
            : directCamera
              ? 'Sign in to open this camera.'
              : '')
        }
        googleAvailable={capabilities?.auth.google !== false}
        passkeysAvailable={capabilities?.auth.passkeys === true}
        onPasskey={() => void authenticatePasskey()}
        onSubmit={(event) => void authenticate(event)}
        onMode={() => {
          setError('');
          setAuthNotice('');
          setMode(mode === 'login' ? 'register' : 'login');
        }}
      />
    );

  if (noticeId)
    return (
      <NoticePage
        id={noticeId}
        email={user.email}
        passkeysAvailable={capabilities?.auth.passkeys === true}
        onDone={(href) => {
          if (href) window.location.assign(href);
          else {
            setNoticeId(null);
            navigate('dashboard');
          }
        }}
        onSignedOut={() => clearLocalSession()}
      />
    );

  if (!household)
    return (
      <main className="shell loading-shell startup-error">
        <Brand />
        <p role="alert">Your household could not be loaded.</p>
        <button className="primary" onClick={retryStartup} type="button">
          Try again
        </button>
        <button
          className="btn secondary"
          onClick={() => void logout()}
          type="button"
        >
          Sign out
        </button>
      </main>
    );

  const cameraSettingsOverlay = selectedDeviceId && (
    <ModalDialog
      className="camera-settings-dialog"
      labelledBy="camera-settings-title"
      onDismiss={closeCameraSettings}
    >
      <section className="camera-settings-panel">
        <CameraSettings
          cameras={cameras.filter(
            (camera) => camera.deviceId === selectedDeviceId,
          )}
          device={devices.find((device) => device.id === selectedDeviceId)}
          error={error}
          onBack={closeCameraSettings}
          onLive={openCamera}
          onRename={(device, name) => void renameDevice(device, name)}
          onDelete={(device) => requestDeleteDevice(device)}
          onLeave={(device) =>
            requestLeaveHostCamera(
              cameras.find((camera) => camera.deviceId === device.id)!,
            )
          }
          onCameraRename={(camera, name) => void renameCamera(camera, name)}
          onCameraDelete={(camera) => requestDeleteCamera(camera)}
          onCameraLeave={(camera) => requestLeaveCamera(camera)}
          onPrivacy={(device) => void setPrivacy(device)}
          onSwitchSource={(camera) => void switchSource(camera)}
          onReconnect={(device) => openPairing(device.id)}
          canManageSettings={
            household?.role === 'owner' || household?.role === 'admin'
          }
          driveState={drive.state}
        />
      </section>
    </ModalDialog>
  );

  // Previous / next camera from the keyboard (ADR 0090): one stop per device.
  function stepCamera(direction: -1 | 1) {
    if (!selectedCamera) return;
    const stops = groupCamerasByDevice(cameras).filter(
      (camera) => camera.enabled && !camera.credentialRevoked,
    );
    const index = stops.findIndex(
      (camera) => camera.deviceId === selectedCamera.deviceId,
    );
    if (stops.length < 2 || index < 0) return;
    const next = stops[(index + direction + stops.length) % stops.length];
    if (next) openCamera(next);
  }

  if (selectedCamera) {
    const liveDevice = devices.find(
      (device) => device.id === selectedCamera.deviceId,
    );
    const siblings = cameras.filter(
      (camera) => camera.deviceId === selectedCamera.deviceId,
    );
    return (
      <>
        <LivePlayerSlot
          camera={selectedCamera}
          enabled={selectedCamera.enabled && !selectedCamera.credentialRevoked}
          privacyMode={selectedCamera.privacyMode}
          onPrivacy={
            liveDevice?.platform === 'android'
              ? async () => {
                  await request(`/api/devices/${liveDevice.id}/privacy`, {
                    body: JSON.stringify({ enabled: !liveDevice.privacyMode }),
                    method: 'PUT',
                  });
                  await loadCameras();
                }
              : undefined
          }
          deviceName={selectedCamera.deviceName}
          viewerCount={selectedCamera.viewerCount}
          onBack={() => goBack(() => navigate('cameras'))}
          onSelectCamera={async (cameraId) => {
            const sibling = siblings.find((camera) => camera.id === cameraId);
            if (!sibling) return;
            await request(`/api/cameras/${cameraId}/activate`, {
              body: '{}',
              method: 'POST',
            });
            if (
              window.location.pathname !==
              '/cameras/' + encodeURIComponent(selectedCamera.id)
            )
              return;
            openCamera(sibling);
            requestedSource.current = {
              id: cameraId,
              until: Date.now() + 8000,
            };
          }}
          siblingCameras={siblings}
          onDevice={() => openCameraSettings(selectedCamera.deviceId)}
          canRecord={household?.role === 'owner'}
          drive={drive}
          canFlip={selectedCamera.canFlip ?? true}
          canPause={selectedCamera.canPause ?? true}
          onStep={stepCamera}
          canEditZones={
            (household?.role === 'owner' || household?.role === 'admin') &&
            liveDevice?.platform === 'android'
          }
          canCast={household?.role === 'owner' || household?.role === 'admin'}
        />
        {cameraSettingsOverlay}
        {pendingConfirm && (
          <ConfirmDialog
            title={pendingConfirm.title}
            description={pendingConfirm.description}
            confirmLabel={pendingConfirm.confirmLabel}
            busy={pendingConfirmBusy || deleting}
            onConfirm={pendingConfirm.onConfirm}
            onCancel={() => {
              if (!deletionBusy.current) setPendingConfirm(null);
            }}
          />
        )}
        {reauthenticationOpen && (
          <ReauthenticationDialog
            allowPasskey={
              capabilities?.auth.passkeys === true && user.hasPasskeys === true
            }
            hasPassword={user.hasPassword !== false}
            allowGoogle={Boolean(
              user.googleLinked && capabilities?.auth.google !== false,
            )}
            onCancel={() => setReauthenticationOpen(null)}
            onConfirmed={reauthenticationOpen}
          />
        )}
      </>
    );
  }

  // One physical host (phone, tablet, or computer) is one user-facing
  // Camera, even when it has multiple lenses/sources registered. The
  // backend keeps cameras and devices distinct; this is purely a frontend
  // presentation grouping.
  const hostCameras = groupCamerasByDevice(cameras);
  const pendingDevices = devices.filter(
    (device) => !cameras.some((camera) => camera.deviceId === device.id),
  );
  // The header and body share one page-container primitive, so they must
  // resolve to the same width tier -- computed once and reused by both.
  const pageWidthClass = contentWidthClass(page);
  return (
    <SidebarProvider>
      <div
        className={`app-shell${page !== 'wall' && !browserCameraActive ? ' app-shell-document' : ''}`}
      >
        <a className="skip-link" href="#main-content">
          Skip to content
        </a>
        <Walkthrough
          key={scope}
          account={user.id}
          home={
            page === 'dashboard' &&
            !isBusy() &&
            !camerasError &&
            !invitation &&
            !pendingConfirm &&
            !pairingOpen &&
            !favoritesEditorOpen &&
            !browserCameraActive &&
            !selectedCamera &&
            !selectedDeviceId &&
            !reauthenticationOpen &&
            !pendingScan()
          }
          fresh={
            ordinaryEntry &&
            (!firstScope.current || firstScope.current === scope) &&
            !cameras.length &&
            !pendingDevices.length
          }
          replay={replay === scope}
          consume={() => setReplay('')}
        />
        <Sidebar
          email={user.email}
          avatarUrl={user.avatarUrl}
          onDownloads={() => navigate('downloads')}
          onLogout={() => void logout()}
          items={(['dashboard', 'cameras', 'events', 'settings'] as const).map(
            (item) => ({
              anchor: item,
              label: pageLabels[item],
              icon: navigationIcons[item]!,
              current: page === item,
              onSelect: () => navigate(item),
            }),
          )}
        />
        <main className="main-content" id="main-content" tabIndex={-1}>
          <header className="app-topbar">
            <div
              className={`page-content-inner page-header-row ${pageWidthClass}`}
            >
              <div className="app-topbar-left">
                <SidebarTrigger />
                <div className="mobile-brand-header">
                  <span className="mark">
                    <Icon name="camera" />
                  </span>{' '}
                  Beacon
                </div>
                <div className="app-topbar-title">
                  <h1 ref={pageHeading} tabIndex={-1} className="page-title">
                    {pageLabels[page]}
                  </h1>
                </div>
              </div>
              <div className="app-topbar-actions">
                {pagesWithAddCamera.has(page) &&
                  !(
                    page === 'dashboard' &&
                    cameras.length === 0 &&
                    pendingDevices.length === 0 &&
                    !camerasError &&
                    (household?.role === 'owner' || household?.role === 'admin')
                  ) &&
                  household?.role !== 'viewer' &&
                  household?.role !== 'guest' && (
                    <button
                      className="btn primary"
                      onClick={() => navigate('camera mode')}
                    >
                      <Icon name="plus" />
                      <span>Add a device</span>
                    </button>
                  )}
              </div>
            </div>
          </header>

          <div className={`page-content-inner page-body ${pageWidthClass}`}>
            {error && (
              <ErrorNotice message={error} onDismiss={() => setError('')} />
            )}
            {!driveReminderDismissed && (
              <DriveExpiredNotice
                drive={drive}
                onDismiss={() => setDriveReminderDismissed(true)}
              />
            )}
            {camerasError && (page === 'dashboard' || page === 'cameras') && (
              <ErrorNotice message={camerasError} onRetry={retryCameras} />
            )}
            {activityNotice && (
              <p className="activity-toast" role="status">
                <Icon name="camera" />
                {activityNotice}
              </p>
            )}

            {page === 'dashboard' && !camerasError && (
              <>
                {cameras.length === 0 &&
                  (household?.role === 'owner' ||
                  household?.role === 'admin' ? (
                    <div className="welcome-home">
                      <h1 data-walk="home">Home</h1>
                      <section className="welcome-panel">
                        <div>
                          <h2>
                            {pendingDevices.length
                              ? 'Finish device setup'
                              : 'Add your first device'}
                          </h2>
                          <p>Connect a spare device to watch it from here.</p>
                          {pendingDevices.length ? (
                            <button
                              className="btn primary"
                              onClick={() => navigate('cameras')}
                            >
                              View pending devices
                            </button>
                          ) : (
                            <div className="welcome-actions">
                              <button
                                data-walk="setup"
                                className="btn primary"
                                onClick={() => navigate('camera mode')}
                              >
                                <Icon name="plus" />
                                Add device
                              </button>
                              <button
                                className="btn secondary"
                                onClick={() =>
                                  navigate('camera mode', '?device=this')
                                }
                              >
                                Use this device as a camera
                              </button>
                            </div>
                          )}
                        </div>
                        <div className="media-path" aria-hidden="true">
                          <span>
                            <Icon name="phone" />
                            Camera device
                          </span>
                          <Icon name="arrow" />
                          <span>
                            <Icon name="browser" />
                            Your viewer
                          </span>
                        </div>
                      </section>
                      <h2>Getting started</h2>
                      <button onClick={() => navigate('downloads')}>
                        <Icon name="download" />
                        Get the app
                      </button>
                      <a href="/trust">
                        <Icon name="shield" />
                        Trust &amp; privacy
                      </a>
                    </div>
                  ) : (
                    <section className="dash-empty">
                      <h1 data-walk="home">No cameras shared with you yet</h1>
                      <p>
                        Ask the household owner or an admin to grant you access
                        to a camera from Settings &rarr; Household sharing.
                      </p>
                    </section>
                  ))}

                {cameras.length > 0 &&
                  (() => {
                    const FAVORITES_DEFAULT = 4;
                    const attentionCameras =
                      household.role === 'owner' || household.role === 'admin'
                        ? hostCameras.filter(needsAttention)
                        : [];
                    const attentionCount = attentionCameras.length;
                    const attentionCamera = attentionCameras[0];
                    const privacyCameras = hostCameras.filter(
                      (camera) => cameraStatus(camera).tone === 'privacy',
                    );
                    const readyCount = hostCameras.filter(
                      (camera) => cameraStatus(camera).available,
                    ).length;

                    const defaultFavoriteIds = hostCameras
                      .slice(0, FAVORITES_DEFAULT)
                      .map((camera) => camera.deviceId);
                    const effectiveFavoriteIds =
                      favoriteDeviceIds ?? defaultFavoriteIds;
                    const favoriteCameras = effectiveFavoriteIds
                      .map((deviceId) =>
                        hostCameras.find(
                          (camera) => camera.deviceId === deviceId,
                        ),
                      )
                      .filter((camera): camera is Camera => Boolean(camera));

                    const hour = new Date().getHours();
                    const greeting =
                      hour < 5 || hour >= 18
                        ? 'Good evening'
                        : hour < 12
                          ? 'Good morning'
                          : 'Good afternoon';

                    let subtitle = `${readyCount} of ${hostCameras.length} camera${
                      hostCameras.length === 1 ? '' : 's'
                    } ${hostCameras.length === 1 ? 'is' : 'are'} ready to view.`;
                    if (privacyCameras.length > 0) {
                      subtitle += ` ${privacyCameras.length} ${
                        privacyCameras.length === 1 ? 'has' : 'have'
                      } privacy on.`;
                    }

                    const attentionTitle =
                      attentionCount === 1
                        ? `${attentionCamera!.deviceName} needs attention`
                        : `${attentionCount} cameras need attention`;
                    const attentionDesc =
                      attentionCount === 1
                        ? cameraStatus(
                            attentionCamera!,
                            isLocalBrowserCamera(attentionCamera!.deviceId),
                          ).explanation
                        : attentionCount <= 4
                          ? attentionCameras
                              .map(
                                (camera) =>
                                  `${camera.deviceName}: ${cameraStatus(camera).label}`,
                              )
                              .join(' · ')
                          : 'Review affected cameras and their status.';

                    return (
                      <div className="home-dashboard">
                        <div className="home-welcome">
                          <h2 data-walk="home">{greeting}</h2>
                          <p>{subtitle}</p>
                        </div>

                        {attentionCount > 0 && (
                          <section className="home-statusbar">
                            <div className="home-status-icon">
                              <Icon name="alert" />
                            </div>
                            <div className="home-status-copy">
                              <strong>{attentionTitle}</strong>
                              <span>{attentionDesc}</span>
                            </div>
                            {attentionCount === 1 ? (
                              cameraStatus(attentionCamera!).label ===
                                'Offline' &&
                              isLocalBrowserCamera(
                                attentionCamera!.deviceId,
                              ) ? (
                                <button
                                  className="home-statuslink"
                                  onClick={() => {
                                    navigate('camera mode');
                                    setBrowserCameraActive(true);
                                  }}
                                >
                                  Continue camera mode &rarr;
                                </button>
                              ) : cameraCanReconnect(attentionCamera!) ? (
                                <button
                                  className="home-statuslink"
                                  onClick={() =>
                                    openPairing(attentionCamera!.deviceId)
                                  }
                                >
                                  Reconnect {attentionCamera!.deviceName} &rarr;
                                </button>
                              ) : (
                                <button
                                  className="home-statuslink"
                                  onClick={() =>
                                    openCameraSettings(
                                      attentionCamera!.deviceId,
                                    )
                                  }
                                >
                                  Check status &rarr;
                                </button>
                              )
                            ) : (
                              <button
                                className="home-statuslink"
                                onClick={() =>
                                  navigate('cameras', '?availability=attention')
                                }
                              >
                                Review {attentionCount} cameras &rarr;
                              </button>
                            )}
                          </section>
                        )}

                        <div className="home-layout">
                          <section className="home-section">
                            <div className="home-section-top">
                              <h3>Favorites</h3>
                              <button
                                type="button"
                                className="textbtn"
                                onClick={() => setFavoritesEditorOpen(true)}
                              >
                                Edit
                              </button>
                            </div>

                            {favoriteCameras.length === 0 ? (
                              <div className="home-favorites-empty">
                                <p>No favorites chosen yet.</p>
                                <button
                                  type="button"
                                  className="btn secondary"
                                  onClick={() => setFavoritesEditorOpen(true)}
                                >
                                  Choose favorites
                                </button>
                              </div>
                            ) : (
                              <div className="favorites-grid">
                                {favoriteCameras.map((camera) => (
                                  <FavoriteCameraCard
                                    key={camera.deviceId}
                                    camera={camera}
                                    canReconnect={cameraCanReconnect(camera)}
                                    onOpen={openCamera}
                                    onDevice={openCameraSettings}
                                    onReconnect={(deviceId) =>
                                      openPairing(deviceId)
                                    }
                                    onRemoveFavorite={(deviceId) =>
                                      toggleFavorite(
                                        deviceId,
                                        defaultFavoriteIds,
                                      )
                                    }
                                    {...(isLocalBrowserCamera(camera.deviceId)
                                      ? {
                                          onContinueCamera: () => {
                                            navigate('camera mode');
                                            setBrowserCameraActive(true);
                                          },
                                        }
                                      : {})}
                                  />
                                ))}
                              </div>
                            )}

                            <div className="footerline">
                              <button
                                type="button"
                                className="textbtn"
                                onClick={() => navigate('cameras')}
                              >
                                View all {hostCameras.length} device
                                {hostCameras.length === 1 ? '' : 's'} &rarr;
                              </button>
                            </div>
                          </section>

                          <aside className="home-sidecol">
                            <section className="sidecard">
                              <div className="sidehead">
                                <h3>Latest activity</h3>
                                <button
                                  type="button"
                                  className="textbtn"
                                  onClick={() => navigate('events')}
                                >
                                  See all
                                </button>
                              </div>
                              <div className="feed">
                                <LatestActivityPreview
                                  key={activityScope}
                                  refreshRevision={motionEventRevision}
                                  onCamera={(cameraId) => {
                                    const camera = cameras.find(
                                      (item) => item.id === cameraId,
                                    );
                                    if (camera) openCamera(camera);
                                  }}
                                />
                              </div>
                              <button
                                type="button"
                                className="allactivity"
                                onClick={() => navigate('events')}
                              >
                                Open Activity
                              </button>
                            </section>

                            <section className="home-shortcut">
                              <button
                                type="button"
                                onClick={() => navigate('cameras')}
                              >
                                <span className="q">
                                  <Icon name="grid" />
                                </span>
                                <span>
                                  <b>Manage devices</b>
                                  <small>
                                    Connections, names and camera settings
                                  </small>
                                </span>
                                <Icon name="chevronRight" />
                              </button>
                            </section>
                          </aside>
                        </div>

                        {favoritesEditorOpen && (
                          <FavoritesEditor
                            cameras={hostCameras}
                            favoriteDeviceIds={effectiveFavoriteIds}
                            onToggle={(deviceId) =>
                              toggleFavorite(deviceId, defaultFavoriteIds)
                            }
                            onDismiss={() => setFavoritesEditorOpen(false)}
                          />
                        )}
                      </div>
                    );
                  })()}
              </>
            )}
            {page === 'wall' && (
              <CameraWall
                key={wallStorageKey(user.id, household?.id ?? '')}
                storageKey={wallStorageKey(user.id, household?.id ?? '')}
                cameras={groupCamerasByDevice(cameras)}
                onBack={() => navigate('cameras')}
                onOpen={(camera) => openCamera(camera)}
              />
            )}

            {page === 'cameras' && (
              <section className="camera-catalog" aria-label="Your cameras">
                {directCamera && !camerasError && (
                  <p role="status">
                    Camera unavailable. Check your account or choose another
                    camera.{' '}
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => navigate('cameras')}
                    >
                      Go to Cameras
                    </button>
                  </p>
                )}
                <HouseholdModeBar />
                {groupCamerasByDevice(cameras).length > 1 && (
                  <div className="camera-catalog-tools">
                    <button
                      className="secondary"
                      onClick={() => navigate('wall')}
                      type="button"
                    >
                      <Icon name="grid" /> Camera wall
                    </button>
                  </div>
                )}
                {pendingDevices.length > 0 && (
                  <ul className="pending-device-list">
                    {pendingDevices.map((device) => (
                      <PendingDeviceRow
                        key={device.id}
                        device={device}
                        onOpen={() => openCameraSettings(device.id)}
                      />
                    ))}
                  </ul>
                )}
                <CameraBrowser cameras={hostCameras} key={user.id}>
                  {(items) =>
                    items.length === 0 && pendingDevices.length === 0 ? (
                      camerasError ? null : (
                        <p className="empty">No cameras yet.</p>
                      )
                    ) : (
                      <div className="camera-tile-grid">
                        {items.map((camera) => (
                          <CameraTile
                            key={camera.deviceId}
                            camera={camera}
                            groupedByHost
                            highlighted={highlightedCameraId === camera.id}
                            onOpen={openCamera}
                            onDevice={openCameraSettings}
                            {...(cameraCanReconnect(camera)
                              ? {
                                  onReconnect: (item: Camera) =>
                                    openPairing(item.deviceId),
                                }
                              : {})}
                            {...(isLocalBrowserCamera(camera.deviceId)
                              ? {
                                  onContinueCamera: () => {
                                    navigate('camera mode');
                                    setBrowserCameraActive(true);
                                  },
                                }
                              : {})}
                            {...(household?.role === 'owner' ||
                            household?.role === 'admin'
                              ? {
                                  onRename: (item: Camera, name: string) =>
                                    renameHostCamera(item, name),
                                }
                              : {})}
                            onDelete={(item) => requestDeleteHostCamera(item)}
                            onLeave={(item) => requestLeaveHostCamera(item)}
                          />
                        ))}
                      </div>
                    )
                  }
                </CameraBrowser>
              </section>
            )}
            {page === 'events' && (
              <>
                <EventsViewSwitch
                  value={eventsView}
                  onChange={changeEventsView}
                />
                <div
                  role="tabpanel"
                  id={`events-view-panel-${eventsView}`}
                  aria-labelledby={`events-view-tab-${eventsView}`}
                >
                  {eventsView === 'clips' ? (
                    <RecordingLibrary
                      key={`clips_${user.id}_${household?.id ?? ''}_${household?.role ?? ''}_${membershipRevision}`}
                      bookmarkStorageKey={`beacon_clip_bookmarks_${user.id}_${household?.id ?? ''}`}
                      onOpenCameras={() => navigate('cameras')}
                      cameras={cameras}
                      canDelete={household?.role === 'owner'}
                      canShare={household?.role === 'owner'}
                      focusRecordingId={focusRecordingId}
                      onFocusHandled={() => setFocusRecordingId(null)}
                      onOpenEvent={(motionEventId) => {
                        setFocusMotionEventId(motionEventId);
                        changeEventsView('activity');
                      }}
                    />
                  ) : (
                    <MotionEventList
                      key={activityScope}
                      filterStorageKey={`beacon_motion_filters_${user.id}_${household?.id ?? ''}`}
                      includeHouseholdActivity={
                        household?.role === 'owner' ||
                        household?.role === 'admin'
                      }
                      refreshRevision={motionEventRevision}
                      clearRevision={motionClearRevision}
                      cameras={cameras}
                      onCamera={(id) => {
                        const camera = cameras.find((item) => item.id === id);
                        if (camera) openCamera(camera);
                      }}
                      onViewClip={(recordingId: string) => {
                        setFocusRecordingId(recordingId);
                        changeEventsView('clips');
                      }}
                      focusMotionEventId={focusMotionEventId}
                      onFocusHandled={() => setFocusMotionEventId(null)}
                    />
                  )}
                </div>
              </>
            )}
            {page === 'diagnostics' &&
              (household.role === 'owner' || household.role === 'admin' ? (
                <Diagnostics
                  key={`diagnostics_${user.id}_${household.id}_${household.role}`}
                />
              ) : (
                <div className="view-body">
                  <p role="status">
                    Connection details are available to household owners and
                    admins.
                  </p>
                  <button
                    className="secondary"
                    onClick={() => navigate('settings', '?section=viewing')}
                    type="button"
                  >
                    Back to settings
                  </button>
                </div>
              ))}
            {page === 'downloads' && (
              <AppDownloads
                variant="app"
                onOpenWeb={() => navigate('dashboard')}
              />
            )}
            {page === 'settings' && (
              <SettingsPage
                onWalk={
                  isBusy()
                    ? undefined
                    : () => {
                        if (isBusy()) return;
                        setReplay(scope);
                        navigate('dashboard');
                      }
                }
                cameras={cameras}
                user={user}
                household={household}
                membershipRevision={membershipRevision}
                googleAvailable={capabilities?.auth.google !== false}
                webPushAvailable={capabilities?.notifications.webPush !== false}
                passkeysAvailable={capabilities?.auth.passkeys === true}
                requestedSection={settingsSection}
                onSectionChange={(section) => {
                  pushRoute(`/settings?section=${section}`);
                  setSettingsSection(section);
                }}
                deleting={deleting}
                onDeleteAccount={requestDeleteAccount}
                onAddDevice={() => navigate('camera mode')}
                onOpenDiagnostics={() => navigate('diagnostics')}
                onCurrentSessionRevoked={clearLocalSession}
                onUserChanged={() => {
                  const session = sessionRevision.current;
                  void request<{ household: HouseholdSession; user: User }>(
                    '/api/auth/me',
                  )
                    .then((result) => {
                      if (session === sessionRevision.current)
                        applyRefreshedSession(result);
                    })
                    .catch(() => undefined);
                }}
              />
            )}
            {page === 'camera mode' &&
              (household?.role === 'guest' ? (
                <section className="add-device-page">
                  <h2>Camera setup needs a household member</h2>
                  <p>
                    Guest access is for viewing shared cameras. Ask a household
                    member to create a one-time pairing code if you want to set
                    up this browser as a camera.
                  </p>
                  <a className="btn secondary" href="/camera-mode/setup">
                    Set up with a pairing code
                  </a>
                </section>
              ) : (
                <>
                  <AddDevicePage
                    onBack={() => navigate('dashboard')}
                    onUseBrowser={() => setBrowserCameraActive(true)}
                  />
                  {browserCameraActive && (
                    <BrowserCameraMode
                      canRecord={household?.role === 'owner'}
                      drive={drive}
                      onBack={() => setBrowserCameraActive(false)}
                    />
                  )}
                </>
              ))}
          </div>
        </main>
        {pairingOpen && (
          <PairingDialog
            busy={pairingBusy}
            code={pairingCode}
            expiresAt={pairingExpiresAt}
            error={error}
            state={pairingState}
            reconnecting={reconnectDeviceId.current !== null}
            onDismiss={cancelPairing}
            onRetry={() => void createPairingCode()}
          />
        )}
        {cameraSettingsOverlay}
        {pendingConfirm && (
          <ConfirmDialog
            title={pendingConfirm.title}
            description={pendingConfirm.description}
            confirmLabel={pendingConfirm.confirmLabel}
            busy={pendingConfirmBusy || deleting}
            onConfirm={pendingConfirm.onConfirm}
            onCancel={() => {
              if (!deletionBusy.current) setPendingConfirm(null);
            }}
          />
        )}
        {invitation && (
          <ConfirmDialog
            title={
              invitationPreview === 'unavailable' ||
              invitationPreview === 'wrong-account'
                ? 'Invitation unavailable'
                : 'Join this household?'
            }
            description={
              <>
                {invitationPreview === 'ready' && invitationDetails ? (
                  <>
                    <InvitationFacts invitation={invitationDetails} />
                    <p>
                      If you were not expecting this, choose Not now. The email
                      also has a link to decline or report it.
                    </p>
                  </>
                ) : invitationPreview === 'checking' ? (
                  <p role="status">Checking the invitation…</p>
                ) : invitationPreview === 'wrong-account' ? (
                  <p role="alert">
                    This invitation is for another email address. Sign in with
                    that account or ask for a new invitation.
                  </p>
                ) : invitationPreview === 'retry' ? (
                  <p role="alert">
                    The invitation could not be checked. Try again.
                  </p>
                ) : (
                  <p role="alert">
                    This invitation is no longer available. Ask the sender for a
                    new one.
                  </p>
                )}
              </>
            }
            cancelLabel={
              invitationPreview === 'unavailable' ||
              invitationPreview === 'wrong-account'
                ? 'Close'
                : 'Not now'
            }
            confirmLabel={
              invitationPreview === 'retry' ? 'Try again' : 'Join household'
            }
            confirmDisabled={invitationPreview === 'checking'}
            showConfirm={
              invitationPreview !== 'unavailable' &&
              invitationPreview !== 'wrong-account'
            }
            destructive={false}
            onConfirm={() =>
              invitationPreview === 'retry'
                ? setInvitationAttempt((attempt) => attempt + 1)
                : joinHousehold(invitation)
            }
            onCancel={() => setInvitation(null)}
          />
        )}
        {reauthenticationOpen && (
          <ReauthenticationDialog
            allowPasskey={
              capabilities?.auth.passkeys === true && user.hasPasskeys === true
            }
            hasPassword={user.hasPassword !== false}
            allowGoogle={Boolean(
              user.googleLinked && capabilities?.auth.google !== false,
            )}
            onCancel={() => setReauthenticationOpen(null)}
            onConfirmed={reauthenticationOpen}
          />
        )}
      </div>
    </SidebarProvider>
  );
}
