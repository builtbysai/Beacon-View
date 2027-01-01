import { isAndroidApp } from './android-shell';
import type { ReactNode } from 'react';
import { AppDownloads } from './AppDownloads';
import './AuthScreen.css';

export function PublicFrame({
  children,
  downloads = false,
  authForm = false,
}: {
  children: ReactNode;
  downloads?: boolean;
  authForm?: boolean;
}) {
  return (
    <div
      className={authForm ? 'auth-editorial auth-form-frame' : 'auth-editorial'}
    >
      <header className="auth-ed-nav">
        <div>
          <a
            href={isAndroidApp() ? '/' : '/?landing=1'}
            className="auth-ed-brand"
            aria-label="Beacon View home"
          >
            <img src="/favicon.svg" alt="" width={24} height={24} /> Beacon View
          </a>
          {downloads ? (
            <a href="/sign-in">Sign in</a>
          ) : (
            !isAndroidApp() && <a href="/downloads">Download</a>
          )}
        </div>
      </header>

      {children}
      <footer className="foot">
        <span>Beacon View · Built by Sai</span>
        <div className="footlinks">
          <a href="/trust">Trust & privacy</a>
          <a href="/privacy">Privacy policy</a>
          <a href="/terms">Terms</a>
          <a href="/contact">Contact</a>
        </div>
      </footer>
    </div>
  );
}

export function PublicDownloads() {
  return (
    <PublicFrame downloads>
      <main className="download-editorial">
        <img
          className="auth-ed-icon"
          src="/icons/icon-192.png"
          alt=""
          width={64}
          height={64}
        />
        <h1>Download Beacon.</h1>
        <p>Choose your device. Start watching or set one up as a camera.</p>
        <AppDownloads
          variant="landing"
          onOpenWeb={() => window.location.assign('/sign-in')}
        />
        <small>Currently in private alpha.</small>
      </main>
    </PublicFrame>
  );
}
