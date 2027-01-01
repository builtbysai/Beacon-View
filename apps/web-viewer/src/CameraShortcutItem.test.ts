import { afterEach, expect, it } from 'vitest';
import { cameraShortcut } from './CameraShortcutItem';
import {
  rememberCameraShortcutReturn,
  restoreCameraShortcutReturn,
} from './camera-shortcut-return';

const id = '12345678-abcd-4567-8123-0123456789ab';
const origin = 'https://viewer.test';
const path = '/cameras/' + id;
afterEach(() => {
  sessionStorage.clear();
  window.history.replaceState({}, '', '/');
});

it('keeps untrusted camera names out of shortcut URL and title control characters', () => {
  const shortcut = cameraShortcut(
    origin,
    id,
    'CON.\r\nIconFile=\\\\host/path:bad\u202e.exe',
  );
  expect(shortcut).toEqual({
    label: 'Beacon View - CON IconFile= host path bad exe',
    href: origin + path,
  });
  expect(cameraShortcut(origin, id, '.. /\0')?.label).toBe(
    'Beacon View - Camera',
  );
  expect(cameraShortcut(origin, id, 'x'.repeat(500))?.label).toBe(
    'Beacon View - ' + 'x'.repeat(48),
  );
});

it('rejects noncanonical origins and camera identifiers', () => {
  for (const source of [
    'http://viewer.test',
    'https://user@viewer.test',
    'https://viewer.test/path',
    'https://viewer.test?token=x',
    'https://viewer.test\r\nIconFile=x',
    'https://viewer.test\\evil',
  ])
    expect(cameraShortcut(source, id, 'Camera')).toBeNull();
  for (const value of [
    '../other',
    id + '?token=x',
    id + '\r\nIconFile=x',
    id + '/',
    id + '#fragment',
    '',
  ])
    expect(cameraShortcut(origin, value, 'Camera')).toBeNull();
});

it.each(['', '?googleSignIn=linkRequired'])(
  'restores explicit Google sign-in return once with query %s',
  (search) => {
    window.history.replaceState({}, '', path);
    rememberCameraShortcutReturn();
    window.history.replaceState({}, '', '/' + search);
    restoreCameraShortcutReturn();
    expect(location.pathname + location.search).toBe(path + search);
    window.history.replaceState({}, '', '/');
    restoreCameraShortcutReturn();
    expect(location.pathname).toBe('/');
  },
);

it.each(['/?googleSignIn=failed', '/?landing=1', '/settings', '/camera-mode'])(
  'discards intent on unrelated or failed return %s',
  (destination) => {
    window.history.replaceState({}, '', path);
    rememberCameraShortcutReturn();
    window.history.replaceState({}, '', destination);
    restoreCameraShortcutReturn();
    expect(location.pathname + location.search).toBe(destination);
    window.history.replaceState({}, '', '/');
    restoreCameraShortcutReturn();
    expect(location.pathname).toBe('/');
  },
);

it('does not override pending pairing or invitations, malformed or expired paths', () => {
  for (const [p, extra] of [
    [path, 'beacon_pending_invite'],
    [path, 'beacon.scan.browser.v1'],
    ['/cameras/../evil', ''],
  ]) {
    window.history.replaceState({}, '', p);
    rememberCameraShortcutReturn();
    if (extra) sessionStorage.setItem(extra, 'fixture');
    window.history.replaceState({}, '', '/');
    restoreCameraShortcutReturn();
    expect(location.pathname).toBe('/');
    sessionStorage.clear();
  }
  sessionStorage.setItem(
    'beacon.camera-shortcut-return.v1',
    JSON.stringify({ path, expires: Date.now() - 1 }),
  );
  restoreCameraShortcutReturn();
  expect(location.pathname).toBe('/');
});
