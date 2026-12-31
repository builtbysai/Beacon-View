// One tab-local attempt. No identifiers, URLs, media, candidate addresses or
// user-supplied strings. Discarded on replacement, privacy or unmount.
export type MediaMilestone =
  'signaling' | 'offer' | 'answer' | 'transport' | 'presented' | 'playback';
export interface MediaAttempt {
  timing: Partial<Record<MediaMilestone, number>>;
  path?: 'Relay' | 'Direct' | undefined;
  ice?: RTCIceConnectionState;
  gathering?: RTCIceGatheringState;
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
    replaceStream(at = performance.now()) {
      const connected = current.timing.transport !== undefined;
      now = at;
      current = {
        timing: connected ? { transport: 0 } : {},
        result: 'pending',
        path: current.path,
      };
      return current;
    },
    sample(report: RTCStatsReport) {
      current = { ...current, path: mediaPath(report) };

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
    network(ice: RTCIceConnectionState, gathering: RTCIceGatheringState) {
      current = { ...current, ice, gathering };
      return current;
    },
    finish(retry: boolean) {
      current = { ...current, result: retry ? 'retrying' : 'ended' };
      return current;
    },
  };
}
// Only the chosen route class crosses this boundary. A nominated pair alone
// does not identify the selected route after an ICE restart.
function mediaPath(report: RTCStatsReport) {
  type TransportRow = {
    type?: string;
    selectedCandidatePairId?: string;
    state?: string;
    localCandidateId?: string;
    remoteCandidateId?: string;
    candidateType?: string;
  };
  const rows: ReadonlyMap<string, TransportRow> = report;
  const lookup = (id?: string): TransportRow | undefined =>
    id ? rows.get(id) : undefined;
  let selected: string | undefined;
  report.forEach((raw) => {
    const row = raw as unknown as TransportRow;
    if (
      row.type === 'transport' &&
      typeof row.selectedCandidatePairId === 'string'
    )
      selected = row.selectedCandidatePairId;
  });
  if (!selected) return;
  const pair = lookup(selected);
  if (pair?.type !== 'candidate-pair' || pair.state !== 'succeeded') return;
  const local = lookup(pair.localCandidateId);
  const remote = lookup(pair.remoteCandidateId);
  if (local?.type !== 'local-candidate' || remote?.type !== 'remote-candidate')
    return;
  if (local.candidateType === 'relay' || remote.candidateType === 'relay')
    return 'Relay';
  const direct = ['host', 'srflx', 'prflx'];
  if (
    direct.includes(local.candidateType ?? '') &&
    direct.includes(remote.candidateType ?? '')
  )
    return 'Direct';
  return undefined;
}
function counter(value: number | undefined) {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}
// Counters are cumulative for a receiver. Never infer a displayed picture
// or a particular network policy from inbound traffic alone.
function waitingStage({ received, decoded, timing, ice }: MediaAttempt) {
  if (ice === 'failed') return 'failed network checks';
  if (decoded !== undefined && decoded > 0)
    return 'decoded video without frame presentation';
  if (received !== undefined && received > 0)
    return decoded === 0
      ? 'received video without decoding'
      : 'received video without a confirmed frame';
  if (timing.transport !== undefined)
    return received === 0
      ? 'connection without a frame received'
      : 'connection without a frame';

  if (ice === 'checking') return 'network checks';
  return undefined;
}
export function describeAttempt(attempt: MediaAttempt) {
  const { timing, result } = attempt;
  const stage = waitingStage(attempt);
  if (result === 'retrying' || result === 'ended') {
    const last =
      timing.presented !== undefined
        ? 'video'
        : timing.playback !== undefined
          ? 'playback'
          : stage !== undefined
            ? stage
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
  if (attempt.ice === 'failed') return 'Network checks failed.';
  if (attempt.decoded && timing.transport !== undefined)
    return 'Video decoded. Waiting for display.';
  if (attempt.received && attempt.decoded === 0)
    return 'Video received. Waiting for decoding.';
  if (timing.transport !== undefined) return 'Connected. Waiting for picture.';
  if (timing.answer !== undefined) return 'Answer sent. Checking network.';
  if (timing.offer !== undefined) return 'Processing offer';
  return timing.signaling !== undefined
    ? 'Waiting for offer'
    : 'Opening signaling';
}
