import { describe, expect, it } from 'vitest';
import {
  assessLocalCamera,
  createLocalCameraFixture,
} from '../../../packages/shared-types/src/local-camera-policy.js';

import type { LocalCameraProposal } from '../../../packages/shared-types/src/device-integration.js';

const proposal: LocalCameraProposal = {
  transport: 'local-network',
  enrollment: 'user-initiated-revocable',
  authorized: true,
  controlUri: 'https://192.168.1.20/onvif/device_service',
  streamUri: 'rtsp://192.168.1.20:554/stream/1',
  controlAuthenticated: true,
  streamAuthenticated: true,
  redirected: false,
  profile: 'T',
  codec: 'H.264',
};

describe('offline local camera proposal', () => {
  it('checks legacy and advanced profiles against the actual proposed stream codec', () => {
    for (const profile of ['S', 'T']) {
      expect(assessLocalCamera({ ...proposal, profile })).toBe(
        'fixture-compatible',
      );
      expect(assessLocalCamera({ ...proposal, profile, codec: 'H.265' })).toBe(
        'unsupported-codec',
      );
    }
    expect(assessLocalCamera({ ...proposal, profile: 'G' })).toBe(
      'unsupported-profile',
    );
  });

  it('rejects malformed proposals and control characters before any normalization', () => {
    for (const input of [null, undefined, [], {}, 'camera', 123]) {
      expect(assessLocalCamera(input)).toBe('authorization-required');
    }
    for (const suffix of ['\n', '\r\n', '\t', '\0', '\\other']) {
      expect(
        assessLocalCamera({
          ...proposal,
          controlUri: proposal.controlUri + suffix,
        }),
      ).toBe('endpoint-denied');
      expect(
        assessLocalCamera({
          ...proposal,
          streamUri: proposal.streamUri + suffix,
        }),
      ).toBe('endpoint-denied');
    }
  });

  it('requires manual authorization and authentication on both paths', () => {
    for (const field of [
      'authorized',
      'controlAuthenticated',
      'streamAuthenticated',
    ]) {
      expect(assessLocalCamera({ ...proposal, [field]: false })).toBe(
        'authorization-required',
      );
    }
    expect(assessLocalCamera({ ...proposal, redirected: true })).toBe(
      'redirect-denied',
    );
  });

  it('pins the returned stream to the authorized literal even on the same subnet', () => {
    expect(
      assessLocalCamera({ ...proposal, streamUri: 'rtsp://192.168.1.21/live' }),
    ).toBe('endpoint-denied');
    for (const host of [
      '10.2.3.4',
      '172.16.0.1',
      '172.31.255.254',
      '192.168.1.20',
    ]) {
      expect(
        assessLocalCamera({
          ...proposal,
          controlUri: 'https://' + host + '/device',
          streamUri: 'rtsp://' + host + '/live',
        }),
      ).toBe('fixture-compatible');
    }
  });

  it('rejects ambiguous hosts on both paths without resolving them', () => {
    for (const host of [
      'camera.local',
      '127.0.0.1',
      '169.254.169.254',
      '[::1]',
      '[::ffff:192.168.1.20]',
      '172.15.0.1',
      '172.32.0.1',
      '100.64.1.2',
      '224.0.0.1',
      '192.168.1.256',
      '010.0.0.1',
      '10.1',
      '0x0a000001',
      '167772161',
      '10.1.2.3:65536',
      '10.1.2.3:0',
    ]) {
      expect(
        assessLocalCamera({
          ...proposal,
          controlUri: 'https://' + host + '/device',
          streamUri: 'rtsp://' + host + '/live',
        }),
      ).toBe('endpoint-denied');
    }
  });

  it('returns only a fixed reason even for sensitive or malformed input', () => {
    for (const streamUri of [
      'rtsp://name:fixture@192.168.1.20/live',
      'rtsp://192.168.1.20/live?key=fixture',
      'rtsp://192.168.1.20/../admin',
      'rtsp://192.168.1.20/%2f',
      'rtsp://192.168.1.20/live#fixture',
      'http://192.168.1.20/live',
      '/live',
    ]) {
      expect(assessLocalCamera({ ...proposal, streamUri })).toBe(
        'endpoint-denied',
      );
    }
  });
});

describe('offline live-video approval', () => {
  it('requires explicit ownership and retires approval permanently on revoke', () => {
    const fixture = createLocalCameraFixture();
    expect(fixture.enroll(proposal, false)).toBe(false);
    expect(fixture.enroll({ ...proposal, authorized: false }, true)).toBe(
      false,
    );
    expect(fixture.authorize(proposal, 'live-video')).toBe(false);
    expect(fixture.enroll(proposal, true)).toBe(true);
    expect(fixture.authorize(proposal, 'live-video')).toBe(true);
    fixture.revoke();
    expect(fixture.authorize(proposal, 'live-video')).toBe(false);
    expect(fixture.enroll(proposal, true)).toBe(false);
  });

  it('pins the selection and rechecks both authenticated paths on every request', () => {
    const fixture = createLocalCameraFixture();
    const selected = { ...proposal };
    expect(fixture.enroll(selected, true)).toBe(true);
    selected.streamUri += '/other';
    expect(fixture.enroll(selected, true)).toBe(false);
    for (const candidate of [
      selected,
      { ...proposal, controlUri: 'https://192.168.1.20:8443/device' },
      {
        ...proposal,
        controlUri: 'https://10.0.0.1/device',
        streamUri: 'rtsp://10.0.0.1/live',
      },
      { ...proposal, profile: 'S' },
      { ...proposal, redirected: true },
      { ...proposal, authorized: false },
      { ...proposal, controlAuthenticated: false },
      { ...proposal, streamAuthenticated: 'true' },
      null,
    ]) {
      expect(fixture.authorize(candidate, 'live-video')).toBe(false);
    }
    for (const scope of ['control', 'listen', 'record', undefined]) {
      expect(fixture.authorize(proposal, scope)).toBe(false);
    }
    expect(fixture.authorize(proposal, 'live-video')).toBe(true);
  });
});
