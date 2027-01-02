import type { IconName } from './Icon';

// Devices is no longer a user-facing destination: a camera-owning phone,
// tablet, or computer is presented as one Camera, managed from Cameras.
export type Page =
  | 'dashboard'
  | 'cameras'
  | 'camera mode'
  | 'wall'
  | 'settings'
  | 'downloads'
  | 'diagnostics'
  | 'events'
  | 'trust'
  | 'contact'
  | 'account deletion';

export const pagePaths: Record<Page, string> = {
  'camera mode': '/camera-mode',
  wall: '/wall',
  cameras: '/cameras',
  dashboard: '/',
  diagnostics: '/diagnostics',
  events: '/events',
  settings: '/settings',
  downloads: '/downloads',
  trust: '/trust',
  contact: '/contact',
  'account deletion': '/account-deletion',
};

export const pageLabels: Record<Page, string> = {
  dashboard: 'Home',
  cameras: 'Cameras',
  events: 'Activity',
  'camera mode': 'Add a device',
  wall: 'Camera wall',
  settings: 'Settings',
  downloads: 'Downloads',
  trust: 'Trust and privacy',
  contact: 'Contact Beacon',
  'account deletion': 'Account deletion',
  diagnostics: 'Connection details',
};

export const navigationIcons: Record<string, IconName> = {
  dashboard: 'home',
  cameras: 'camera',
  events: 'activity',
  settings: 'settings',
};

export const pagesWithAddCamera: ReadonlySet<Page> = new Set([
  'dashboard',
  'cameras',
]);

const pageContentWidth: Partial<Record<Page, 'medium' | 'wide'>> = {
  dashboard: 'wide',
  cameras: 'wide',
  events: 'wide',
  wall: 'wide',
  settings: 'wide',
  downloads: 'medium',
  'camera mode': 'medium',
};

export function contentWidthClass(page: Page): string {
  const width = pageContentWidth[page];
  return width ? `workspace-${width}` : '';
}

function routeId(segment: string | undefined): string | null {
  if (!segment) return null;
  try {
    const id = decodeURIComponent(segment);
    return !id.trim() || id === '.' || id === '..' || /[/\\?#\p{Cc}]/u.test(id)
      ? null
      : id;
  } catch {
    return null;
  }
}

export function cameraIdFromPath(
  pathname = window.location.pathname,
): string | null {
  return routeId(pathname.match(/^\/cameras\/([^/]+)$/)?.[1]);
}

export function legacyDeviceIdFromPath(
  pathname = window.location.pathname,
): string | null {
  const match = pathname.match(/^\/devices\/([^/]+)$/);
  return routeId(match?.[1]);
}

export function deviceSettingsIdFromPath(
  pathname = window.location.pathname,
): string | null {
  const legacy = legacyDeviceIdFromPath(pathname);
  if (legacy) return legacy;
  const match = pathname.match(/^\/cameras\/([^/]+)\/settings$/);
  return routeId(match?.[1]);
}

export function pageFromPath(pathname = window.location.pathname): Page | null {
  // These entry points have dedicated handlers in App before workspace rendering.
  if (
    [
      '/sign-in',
      '/join',
      '/account/notice',
      '/pair',
      '/auth/desktop/complete',
      '/account/verify-email',
      '/account/reset-password',
    ].includes(pathname) ||
    routeId(pathname.match(/^\/(?:g|shared)\/([^/]+)$/)?.[1])
  )
    return 'dashboard';
  if (pathname === '/camera-mode/setup') return 'camera mode';
  if (cameraIdFromPath(pathname) || deviceSettingsIdFromPath(pathname)) {
    return 'cameras';
  }
  return (
    (Object.entries(pagePaths).find(([, path]) => path === pathname)?.[0] as
      Page | undefined) ?? null
  );
}

export function pairingLink(code: string): string {
  const url = new URL('/pair', window.location.origin);
  url.searchParams.set('code', code);
  return url.toString();
}

export function browserCameraSetupLink(code: string): string {
  const url = new URL('/camera-mode/setup', window.location.origin);
  url.searchParams.set('code', code);
  return url.toString();
}

/** Only accept a pairing code or a Beacon setup URL from this origin. */
export function pairingCodeFromScan(value: string): string | null {
  const trimmed = value.trim();
  const code = /^[A-HJ-NP-Z2-9]{10}$/i.test(trimmed)
    ? trimmed
    : (() => {
        try {
          const url = new URL(trimmed);
          if (
            url.origin !== window.location.origin ||
            !['/pair', '/camera-mode/setup'].includes(url.pathname)
          )
            return null;
          return url.searchParams.get('code');
        } catch {
          return null;
        }
      })();
  return code && /^[A-HJ-NP-Z2-9]{10}$/i.test(code) ? code.toUpperCase() : null;
}

export function eventsUrl(): string {
  const url = new URL('/api/events', window.location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}
