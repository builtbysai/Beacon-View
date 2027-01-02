import { describe, expect, it } from 'vitest';

import { capabilitySummary, relativeLastSeen } from './device-presentation';

describe('device presentation', () => {
  const now = Date.parse('2026-09-11T00:00:00.000Z');

  it('presents missing and recent presence without leaking protocol values', () => {
    expect(relativeLastSeen(null, now)).toBe('Never');
    expect(relativeLastSeen('broken', now)).toBe('Unknown');
    expect(relativeLastSeen('2026-09-11T00:00:01Z', now)).toBe('Unknown');
    expect(relativeLastSeen('2026-09-10T23:59:30.000Z', now)).toBe('Just now');
    expect(relativeLastSeen('2026-09-10T23:45:00.000Z', now)).toBe(
      '15 min ago',
    );
    expect(relativeLastSeen('2026-09-10T21:00:00.000Z', now)).toBe('3 hr ago');
  });

  it('shows only explicitly reported features and valid source limits', () => {
    expect(capabilitySummary(undefined)).toBeNull();
    expect(capabilitySummary({ clipRecording: false })).toBeNull();
    expect(
      capabilitySummary({
        audio: 'false',
        internal_key: 'secret',
        maxSimultaneousSources: -1,
      }),
    ).toBeNull();
    expect(
      capabilitySummary({
        clipRecording: true,
        simultaneousCapture: false,
        maxSimultaneousSources: 1,
      }),
    ).toBe('Clip recording · One source at a time');
    expect(
      capabilitySummary({
        zoom: true,
        simultaneousCapture: false,
        maxSimultaneousSources: 2,
      }),
    ).toBe('Zoom');
  });
});
