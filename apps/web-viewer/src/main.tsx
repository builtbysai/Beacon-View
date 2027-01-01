import { captureClaimLink } from './claim-intent';
import { createRoot } from 'react-dom/client';

import { App } from './App';
import { AppErrorBoundary } from './AppErrorBoundary';
import { UpdateBanner } from './UpdateBanner';
import { ScreenshotShareHint } from './ScreenshotShare';
import { finishDriveConnectPopup } from './drive-recording';
import { VisualTestHarness } from './VisualTestHarness';
// Inter is served from this origin: no request to a third-party font host (V12).
import '@fontsource-variable/inter';
import './styles.css';
import './FinalVisualPass.css';
import './pwa-install';

captureClaimLink();
const root = document.querySelector<HTMLDivElement>('#root');

if (!root) throw new Error('Application root element was not found');

const visualTest =
  import.meta.env.DEV &&
  new URLSearchParams(window.location.search).get('beaconVisual') === 'live';

// Google's Drive consent opened in a popup over a live view: report back to
// that page and close, rather than loading a second copy of the app.
if (!finishDriveConnectPopup())
  createRoot(root).render(
    visualTest ? (
      <VisualTestHarness />
    ) : (
      <>
        <AppErrorBoundary>
          <App />
        </AppErrorBoundary>
        <UpdateBanner />
        <ScreenshotShareHint />
      </>
    ),
  );

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js');
  });
}
