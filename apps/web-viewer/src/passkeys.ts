import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { isAndroidApp } from './android-shell';
import { isDesktopShell } from './desktop-shell';
import { request } from './api';

/** Native clients get their own system-browser/Credential Manager handoff in a later release. */
export function supportsPasskeys(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    Boolean(navigator.credentials) &&
    !isAndroidApp() &&
    !isDesktopShell()
  );
}

export function passkeyError(error: unknown): string {
  if (
    error instanceof DOMException &&
    (error.name === 'NotAllowedError' || error.name === 'AbortError')
  )
    return 'Passkey request canceled. Try again or use another sign-in method.';
  return 'The passkey request did not complete. Try again or use another sign-in method.';
}

type Options<T> = { options: T; ceremony: string };
function post<T>(path: string, body: unknown = {}) {
  return request<T>(path, { method: 'POST', body: JSON.stringify(body) });
}

export async function signInWithPasskey(): Promise<void> {
  if (!supportsPasskeys()) throw new Error('Passkeys unavailable');
  const { startAuthentication } = await import('@simplewebauthn/browser');
  const { options, ceremony } = await post<
    Options<PublicKeyCredentialRequestOptionsJSON>
  >('/api/auth/passkeys/options');
  const credential = await startAuthentication({ optionsJSON: options });
  await post('/api/auth/passkeys/verify', { ceremony, credential });
}

export async function registerPasskey(label: string): Promise<void> {
  if (!supportsPasskeys()) throw new Error('Passkeys unavailable');
  const { startRegistration } = await import('@simplewebauthn/browser');
  const { options, ceremony } = await post<
    Options<PublicKeyCredentialCreationOptionsJSON>
  >('/api/account/passkeys/register/options');
  const credential = await startRegistration({ optionsJSON: options });
  await post('/api/account/passkeys/register/verify', {
    ceremony,
    credential,
    label,
  });
}

export async function reauthenticateWithPasskey(): Promise<void> {
  if (!supportsPasskeys()) throw new Error('Passkeys unavailable');
  const { startAuthentication } = await import('@simplewebauthn/browser');
  const { options, ceremony } = await post<
    Options<PublicKeyCredentialRequestOptionsJSON>
  >('/api/account/passkeys/reauth/options');
  const credential = await startAuthentication({ optionsJSON: options });
  await post('/api/account/passkeys/reauth/verify', { ceremony, credential });
}
