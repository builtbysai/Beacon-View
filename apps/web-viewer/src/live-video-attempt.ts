// One tab-local attempt. No identifiers, URLs, media, candidate addresses or
// user-supplied strings. Discarded on replacement, privacy or unmount.
export type MediaMilestone =
  'signaling' | 'offer' | 'answer' | 'transport' | 'presented' | 'playback';
export interface MediaAttempt {
  timing: Partial<Record<MediaMilestone, number>>;
  decoded?: number | undefined;
  received?: number | undefined;
  result: 'pending' | 'retrying' | 'ended' | 'rendered' | 'fallback';
}
export function startMediaAttempt(now = performance.now()) {
  let current: MediaAttempt = { timing: {}, result: 'pending' };
  return {
    mark(stage: MediaMilestone, at = performance.now()) {
      if (current.timing[stage] !== undefined) return current;
      current = {
        ...current,
        timing: {
          ...current.timing,
          [stage]: Math.max(0, Math.round(at - now)),
        },
        result:
          stage === 'presented'
            ? 'rendered'
            : stage === 'playback'
              ? 'fallback'
              : current.result,
      };
      return current;
    },
    sample(report: RTCStatsReport) {
      report.forEach((entry) => {
        const row = entry as {
          type?: string;
          kind?: string;
          mediaType?: string;
          framesDecoded?: number;
          framesReceived?: number;
        };
        if (
          row.type !== 'inbound-rtp' ||
          (row.kind ?? row.mediaType) !== 'video'
        )
          return;
        current = {
          ...current,
          decoded: counter(row.framesDecoded),
          received: counter(row.framesReceived),
        };
      });
      return current;
    },
    finish(retry: boolean) {
      current = { ...current, result: retry ? 'retrying' : 'ended' };
      return current;
    },
  };
}
function counter(value: number | undefined) {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}
export function describeAttempt({ timing, result }: MediaAttempt) {
  if (result === 'retrying' || result === 'ended') {
    const last =
      timing.presented !== undefined
        ? 'video'
        : timing.playback !== undefined
          ? 'playback'
          : timing.transport !== undefined
            ? 'connection without a frame'
            : timing.answer !== undefined
              ? 'answer'
              : timing.offer !== undefined
                ? 'offer'
                : timing.signaling !== undefined
                  ? 'signaling'
                  : 'request';
    return (
      (result === 'retrying' ? 'Retrying after ' : 'Stopped after ') + last
    );
  }
  if (timing.presented !== undefined)
    return 'First frame submitted in ' + timing.presented + ' ms';
  if (timing.playback !== undefined)
    return 'Playback event after ' + timing.playback + ' ms (estimated)';
  if (timing.transport !== undefined) return 'Connected. Waiting for picture.';
  if (timing.answer !== undefined) return 'Answer sent. Checking network.';
  if (timing.offer !== undefined) return 'Processing offer';
  return timing.signaling !== undefined
    ? 'Waiting for offer'
    : 'Opening signaling';
}
