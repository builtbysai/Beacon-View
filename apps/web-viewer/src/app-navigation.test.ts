import { describe, expect, it } from 'vitest';
import {
  browserCameraSetupLink,
  contentWidthClass,
  deviceSettingsIdFromPath,
  legacyDeviceIdFromPath,
  pageFromPath,
  pairingCodeFromScan,
} from './app-navigation';

it('recognizes the downloads page without treating a published file as navigation', () => {
  expect(pageFromPath('/downloads')).toBe('downloads');
  expect(pageFromPath('/downloads/manifest.json')).not.toBe('downloads');
});

describe('application navigation', () => {
  it('distinguishes known routes from invalid links', () => {
    expect(pageFromPath('/settings')).toBe('settings');
    expect(pageFromPath('/cameras/device-1/settings')).toBe('cameras');
    expect(pageFromPath('/cameras/front%20door')).toBe('cameras');
    for (const path of [
      '/not-a-route',
      '/cameras/%',
      '/devices/%E0%A4',
      '/cameras/%ZZ/settings',
      '/cameras/a%2Fb',
      '/cameras/a/extra',
    ]) {
      expect(deviceSettingsIdFromPath(path)).toBeNull();
      expect(pageFromPath(path)).toBeNull();
    }
  });

  it('preserves dedicated public and authenticated entry points', () => {
    for (const path of [
      '/sign-in',
      '/join',
      '/account/notice',
      '/pair',
      '/auth/desktop/complete',
      '/account/verify-email',
      '/account/reset-password',
      '/g/synthetic-token',
      '/shared/synthetic-token',
    ]) {
      expect(pageFromPath(path)).toBe('dashboard');
    }
    expect(pageFromPath('/camera-mode/setup')).toBe('camera mode');
    for (const path of ['/g/%ZZ', '/shared/a/extra', '/devices/%2F']) {
      expect(pageFromPath(path)).toBeNull();
    }
  });
  it('keeps legacy device bookmarks compatible with camera settings', () => {
    expect(legacyDeviceIdFromPath('/devices/front%20door')).toBe('front door');
    expect(deviceSettingsIdFromPath('/devices/front%20door')).toBe(
      'front door',
    );
    expect(deviceSettingsIdFromPath('/cameras/front%20door/settings')).toBe(
      'front door',
    );
    expect(deviceSettingsIdFromPath('/cameras')).toBeNull();
  });

  it('keeps page width policy in the navigation module', () => {
    expect(contentWidthClass('cameras')).toBe('workspace-wide');
    expect(contentWidthClass('settings')).toBe('workspace-wide');
  });

  it('accepts only a code or same-origin Beacon pairing QR', () => {
    const code = 'ABCDEFGH23';
    expect(pairingCodeFromScan(code.toLowerCase())).toBe(code);
    const setup = browserCameraSetupLink(code);
    expect(new URL(setup).pathname).toBe('/camera-mode/setup');
    expect(pairingCodeFromScan(setup)).toBe(code);
    expect(
      pairingCodeFromScan(
        new URL(`/pair?code=${code}`, window.location.origin).toString(),
      ),
    ).toBe(code);
    expect(
      pairingCodeFromScan(`https://evil.example/pair?code=${code}`),
    ).toBeNull();
    expect(
      pairingCodeFromScan(
        new URL(`/g/${code}`, window.location.origin).toString(),
      ),
    ).toBeNull();
    expect(pairingCodeFromScan('javascript:alert(1)')).toBeNull();
  });
});
