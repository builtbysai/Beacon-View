import { describe, expect, it } from 'vitest';
import { describeAttempt, startMediaAttempt } from './live-video-attempt';

describe('local media milestones', () => {
  it('reports signaling, transport and presentation independently', () => {
    const run = startMediaAttempt(100);
    expect(describeAttempt(run.mark('answer', 120))).toContain(
      'Checking network',
    );
    expect(describeAttempt(run.mark('transport', 200))).toContain(
      'Waiting for picture',
    );
    expect(describeAttempt(run.mark('presented', 350))).toContain('250 ms');
    expect(run.mark('presented', 900).timing.presented).toBe(250);
    expect(describeAttempt(run.finish(false))).toBe('Stopped after video');
  });
  it('records only bounded numeric video observations and distinguishes fallback', () => {
    const run = startMediaAttempt(0);
    const report = new Map([
      [
        'v',
        {
          type: 'inbound-rtp',
          kind: 'video',
          framesReceived: 18,
          framesDecoded: 7,
          ip: 'synthetic.invalid',
          sdp: 'private',
        },
      ],
      ['a', { type: 'inbound-rtp', kind: 'audio', framesReceived: 500 }],
    ]);
    const stats = run.sample(report);
    expect(stats).toEqual({
      result: 'pending',
      timing: {},
      received: 18,
      decoded: 7,
    });
    expect(describeAttempt(run.mark('playback', 30))).toContain('estimated');
    expect(startMediaAttempt(100).finish(true)).toEqual({
      result: 'retrying',
      timing: {},
    });
  });
  it('reports a transport timeout without claiming a picture', () => {
    const run = startMediaAttempt(0);
    run.mark('transport', 45);
    expect(describeAttempt(run.finish(true))).toMatch(/without a frame/);
  });
});

it('shows only a selected path before RTP arrives, without candidate details', () => {
  const run = startMediaAttempt(100);
  const report = new Map<string, Record<string, unknown>>([
    ['transport', { type: 'transport', selectedCandidatePairId: 'selected' }],
    [
      'selected',
      {
        type: 'candidate-pair',
        state: 'succeeded',
        localCandidateId: 'local',
        remoteCandidateId: 'remote',
      },
    ],
    [
      'local',
      {
        type: 'local-candidate',
        candidateType: 'host',
        address: 'hidden.invalid',
      },
    ],
    [
      'remote',
      {
        type: 'remote-candidate',
        candidateType: 'relay',
        url: 'not-for-display',
      },
    ],
  ]);
  const sample = () => run.sample(report);
  expect(sample()).toEqual({ result: 'pending', timing: {}, path: 'Relay' });
  report.get('remote')!.candidateType = 'srflx';
  expect(sample().path).toBe('Direct');
  report.delete('transport');
  expect(sample().path).toBeUndefined();
});
it('does not report a previous picture when replacement gets no frames', () => {
  const run = startMediaAttempt(0);
  run.mark('transport', 10);
  run.mark('presented', 20);
  expect(describeAttempt(run.replaceStream(30))).toContain(
    'Waiting for picture',
  );
  expect(describeAttempt(run.finish(true))).toContain('without a frame');
});

it('distinguishes an ICE failure from decoding and submission without inventing a cause', () => {
  const run = startMediaAttempt(0);
  run.mark('answer', 2);
  run.mark('transport', 3);
  expect(describeAttempt(run.network('failed', 'complete'))).toMatch(
    /Network checks failed/,
  );
  expect(describeAttempt(run.finish(true))).toMatch(/failed network checks/);
  const media = startMediaAttempt(0);
  media.mark('transport', 5);
  function sample(framesReceived: number, framesDecoded: number) {
    return media.sample(
      new Map([
        [
          'v',
          { type: 'inbound-rtp', kind: 'video', framesReceived, framesDecoded },
        ],
      ]),
    );
  }
  expect(describeAttempt(sample(4, 0))).toMatch(/Waiting for decoding/);
  expect(describeAttempt(sample(4, 3))).toMatch(/Waiting for display/);
  expect(describeAttempt(media.finish(false))).toContain(
    'without frame presentation',
  );
});
