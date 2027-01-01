import { rememberCameraShortcutReturn } from './camera-shortcut-return';
import { PublicFrame } from './PublicFrame';
import { useState, useEffect, type FormEvent } from 'react';
import { androidApp, isAndroidApp } from './android-shell';
import { ApiError, request } from './api';
import { Icon } from './Icon';
import { supportsPasskeys } from './passkeys';
import { isDesktopShell } from './desktop-shell';

export function AuthScreen({
  mode: initialMode,
  busy,
  error,
  notice = '',
  googleAvailable = true,
  passkeysAvailable = false,
  onPasskey,
  onSubmit,
  onMode,
}: {
  mode: 'login' | 'register';
  busy: boolean;
  error: string;
  /** A non-error message, such as "check your email" after sign-up. */
  notice?: string;
  googleAvailable?: boolean;
  passkeysAvailable?: boolean;
  onPasskey?: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onMode: () => void;
}) {
  const [view, setView] = useState<'login' | 'register' | 'forgot-password'>(
    initialMode,
  );
  const [showPassword, setShowPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetSent, setResetSent] = useState(false);
  const [resetError, setResetError] = useState('');
  const [localBusy, setLocalBusy] = useState(false);

  // Read once, then cleared from the address bar so a reload does not repeat the
  // alert (V76).
  const [googleResult] = useState(() =>
    new URLSearchParams(window.location.search).get('googleSignIn'),
  );
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.has('googleSignIn')) return;
    params.delete('googleSignIn');
    const query = params.toString();
    window.history.replaceState(
      null,
      '',
      window.location.pathname + (query ? '?' + query : ''),
    );
  }, []);

  const confirmMismatch =
    view === 'register' &&
    confirmPassword.length > 0 &&
    confirmPassword !== password;
  const isBusy = busy || localBusy;

  useEffect(() => {
    setView(initialMode);
  }, [initialMode]);

  useEffect(() => {
    setShowPassword(false);
    setPassword('');
    setConfirmPassword('');
    setResetSent(false);
    setResetError('');
  }, [view]);

  async function onResetSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isBusy) return;
    const email =
      (new FormData(event.currentTarget).get('email') as string | null) ?? '';
    setLocalBusy(true);
    setResetError('');
    try {
      await request<void>('/api/auth/password-reset/request', {
        body: JSON.stringify({ email }),
        method: 'POST',
      });
      // The server answers the same whether or not the account exists.
      setResetSent(true);
    } catch (error) {
      // Only failures that say nothing about the account are shown (V69): being
      // told "sent" when nothing could be sent leaves a person waiting for mail.
      setResetError(
        error instanceof ApiError && error.status === 429
          ? 'Too many reset requests. Wait a little while, then try again.'
          : error instanceof ApiError && error.status === 503
            ? 'Password reset email is not available right now. Try again later.'
            : 'Beacon could not be reached. Check your connection and try again.',
      );
    } finally {
      setLocalBusy(false);
    }
  }

  const googleHref =
    view === 'register'
      ? '/api/auth/google?intent=addPassword'
      : '/api/auth/google';

  const inAndroidApp = isAndroidApp();
  const canUsePasskey =
    passkeysAvailable && Boolean(onPasskey) && supportsPasskeys();

  const googleOption = googleAvailable ? (
    <a
      className="google"
      href={googleHref}
      onClick={(event) => {
        if (
          view === 'login' &&
          !inAndroidApp &&
          !isDesktopShell() &&
          event.button === 0 &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          !event.shiftKey
        )
          rememberCameraShortcutReturn();
      }}
    >
      <GoogleMark /> Continue with Google
    </a>
  ) : (
    <span className="google" aria-disabled="true">
      <GoogleMark /> Google sign-in unavailable
    </span>
  );
  return (
    <PublicFrame authForm>
      <main className="auth">
        <section className="stage">
          <section className="card" aria-live="polite">
            <img
              className="auth-ed-icon"
              src="/icons/icon-192.png"
              alt=""
              width={64}
              height={64}
            />
            {googleResult === 'linkRequired' && view !== 'forgot-password' && (
              <div className="auth-alert auth-info-block" role="alert">
                Google sign-in succeeded, but you need to sign in with your
                password first to link the account. Once you do, we'll link your
                Google account automatically.
              </div>
            )}

            {googleResult === 'failed' && view !== 'forgot-password' && (
              <div className="auth-alert auth-error-block" role="alert">
                Google sign-in could not be completed. Please try again.
              </div>
            )}

            {notice && view !== 'forgot-password' && (
              <div className="auth-alert" role="status">
                {notice}
              </div>
            )}

            {error && view !== 'forgot-password' && (
              <div className="auth-alert auth-error-block" role="alert">
                {error}
              </div>
            )}

            {view === 'login' && (
              <div className="view active" id="signin">
                <div className="card-head">
                  <h1>Sign in to Beacon.</h1>
                  <p>Access your cameras and connected devices.</p>
                </div>
                {googleOption}
                <div className="divider">or use your email</div>
                <form aria-label="Password sign in" onSubmit={onSubmit}>
                  <div className="field">
                    <div className="labelrow">
                      <label htmlFor="email">Email address</label>
                    </div>
                    <input
                      id="email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      placeholder="name@example.com"
                      required
                      disabled={isBusy}
                    />
                  </div>
                  <div className="field">
                    <div className="labelrow">
                      <label htmlFor="password">Password</label>
                      <button
                        type="button"
                        className="textlink"
                        onClick={() => setView('forgot-password')}
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="password">
                      <input
                        id="password"
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        disabled={isBusy}
                      />
                      <button
                        className="eye"
                        type="button"
                        aria-label={
                          showPassword ? 'Hide password' : 'Show password'
                        }
                        onClick={() => setShowPassword(!showPassword)}
                      >
                        {showPassword ? 'Hide' : 'Show'}
                      </button>
                    </div>
                  </div>
                  <button className="primary" disabled={isBusy}>
                    {isBusy ? 'Signing in…' : 'Sign in'}
                  </button>
                </form>
                {canUsePasskey && (
                  <button
                    className="auth-ed-passkey"
                    type="button"
                    disabled={isBusy}
                    onClick={onPasskey}
                  >
                    <Icon name="lock" /> Use a passkey
                  </button>
                )}
                <p className="switch">
                  New to Beacon?{' '}
                  <button
                    onClick={() => {
                      setView('register');
                      onMode();
                    }}
                  >
                    Create an account
                  </button>
                </p>
                <p className="switch">
                  {inAndroidApp ? (
                    <a
                      href="/camera-mode/setup"
                      onClick={(event) => {
                        event.preventDefault();
                        void androidApp
                          .openCameraScreen()
                          .catch(() => undefined);
                      }}
                    >
                      Use this phone as a camera
                    </a>
                  ) : (
                    <a href="/camera-mode/setup">
                      Use this browser as a camera
                    </a>
                  )}
                </p>
              </div>
            )}

            {view === 'register' && (
              <div className="view active" id="create">
                <div className="card-head">
                  <h1>Create your account.</h1>
                  <p>Set up Beacon on your devices.</p>
                </div>
                {googleOption}
                <div className="divider">or use your email</div>
                <form
                  aria-label="Create an account"
                  onSubmit={(e) => {
                    if (password !== confirmPassword) {
                      e.preventDefault();
                      return;
                    }
                    onSubmit(e);
                  }}
                >
                  <div className="field">
                    <div className="labelrow">
                      <label htmlFor="newemail">Email address</label>
                    </div>
                    <input
                      id="newemail"
                      name="email"
                      type="email"
                      autoComplete="email"
                      placeholder="name@example.com"
                      required
                      disabled={isBusy}
                    />
                  </div>
                  <div className="field">
                    <div className="labelrow">
                      <label htmlFor="newpass">Password</label>
                    </div>
                    <div className="password">
                      <input
                        id="newpass"
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        disabled={isBusy}
                      />
                      <button
                        className="eye"
                        type="button"
                        aria-label={
                          showPassword ? 'Hide password' : 'Show password'
                        }
                        onClick={() => setShowPassword(!showPassword)}
                      >
                        {showPassword ? 'Hide' : 'Show'}
                      </button>
                    </div>
                  </div>
                  <p className="helper">Use at least 12 characters.</p>
                  <div className="field">
                    <div className="labelrow">
                      <label htmlFor="confirm">Confirm password</label>
                    </div>
                    <input
                      id="confirm"
                      name="confirm-password"
                      type="password"
                      autoComplete="new-password"
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      aria-invalid={confirmMismatch}
                      disabled={isBusy}
                    />
                    {confirmMismatch && (
                      <p
                        className="helper"
                        style={{ color: 'var(--danger)', marginTop: '4px' }}
                      >
                        Passwords don't match.
                      </p>
                    )}
                  </div>
                  <button
                    className="primary"
                    disabled={isBusy || confirmMismatch}
                  >
                    {isBusy ? 'Creating account…' : 'Create account'}
                  </button>
                </form>
                <p className="switch">
                  Already have an account?{' '}
                  <button
                    onClick={() => {
                      setView('login');
                      onMode();
                    }}
                  >
                    Sign in
                  </button>
                </p>
              </div>
            )}

            {view === 'forgot-password' && !resetSent && (
              <div className="view active" id="forgot">
                <div className="card-head">
                  <h2>Reset your password</h2>
                  <p>Enter your email and we'll send you a reset link.</p>
                </div>
                <form
                  aria-label="Request a password reset"
                  onSubmit={(event) => void onResetSubmit(event)}
                >
                  <div className="field">
                    <div className="labelrow">
                      <label htmlFor="resetemail">Email</label>
                    </div>
                    <input
                      id="resetemail"
                      name="email"
                      type="email"
                      autoComplete="email"
                      placeholder="name@example.com"
                      required
                      disabled={isBusy}
                    />
                  </div>
                  {resetError && <p role="alert">{resetError}</p>}
                  <button className="primary" disabled={isBusy}>
                    {isBusy ? 'Sending...' : 'Send reset link'}
                  </button>
                </form>
                <p className="switch">
                  <button onClick={() => setView('login')}>
                    ← Back to sign in
                  </button>
                </p>
              </div>
            )}

            {view === 'forgot-password' && resetSent && (
              <div className="view active" id="sent">
                <div className="success">✓</div>
                <div className="card-head">
                  <h2>Check your email</h2>
                  <p>
                    If an account exists for that address, you'll receive a
                    password reset link shortly.
                  </p>
                </div>
                <button className="primary" onClick={() => setView('login')}>
                  Back to sign in
                </button>
              </div>
            )}
          </section>
        </section>
      </main>
    </PublicFrame>
  );
}

function GoogleMark() {
  return (
    <svg className="g" aria-hidden="true" viewBox="0 0 48 48">
      <path
        fill="#4285F4"
        d="M43.6 24.5c0-1.5-.1-2.9-.4-4.3H24v8.2h11a9.4 9.4 0 0 1-4.1 6.1v5.1h6.6c3.9-3.6 6.1-8.8 6.1-15.1z"
      />
      <path
        fill="#34A853"
        d="M24 44c5.5 0 10.1-1.8 13.5-4.9l-6.6-5.1c-1.8 1.2-4.2 2-6.9 2-5.3 0-9.8-3.6-11.4-8.4H5.8v5.2A20 20 0 0 0 24 44z"
      />
      <path
        fill="#FBBC05"
        d="M12.6 27.6a12 12 0 0 1 0-7.2v-5.2H5.8a20 20 0 0 0 0 17.6z"
      />
      <path
        fill="#EA4335"
        d="M24 12c3 0 5.7 1 7.8 3l5.9-5.9A19.6 19.6 0 0 0 24 4 20 20 0 0 0 5.8 15.2l6.8 5.2C14.2 15.6 18.7 12 24 12z"
      />
    </svg>
  );
}
