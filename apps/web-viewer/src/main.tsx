import { captureClaimLink } from './claim-intent';
import { restoreCameraShortcutReturn } from './camera-shortcut-return';
import { createRoot } from 'react-dom/client';

import { App } from './App';
import { AppErrorBoundary } from './AppErrorBoundary';
import { UpdateBanner } from './UpdateBanner';
import { finishDriveConnectPopup } from './drive-recording';
import { lazyPage } from './lazy-page';
// Inter is served from this origin: no request to a third-party font host (V12).
import '@fontsource-variable/inter';
import './styles.css';
import './FinalVisualPass.css';
import './pwa-install';

captureClaimLink();
restoreCameraShortcutReturn();
const root = document.querySelector<HTMLDivElement>('#root');

if (!root) throw new Error('Application root element was not found');

const VisualTestHarness =
  import.meta.env.DEV &&
  new URLSearchParams(window.location.search).get('beaconVisual') === 'live'
    ? lazyPage(() =>
        import('./VisualTestHarness').then((module) => ({
          default: module.VisualTestHarness,
        })),
      )
    : null;

// Google's Drive consent opened in a popup over a live view: report back to
// that page and close, rather than loading a second copy of the app.
if (!finishDriveConnectPopup())
  createRoot(root).render(
    VisualTestHarness ? (
      <VisualTestHarness />
    ) : (
      <>
        <AppErrorBoundary>
          <App />
        </AppErrorBoundary>
        <UpdateBanner />
      </>
    ),
  );

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js');
  });
}
import './Welcome.css';
