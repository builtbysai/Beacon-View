export interface StreamQuality {
  bitrateKbps: number | null;
  fps: number | null;
  packetsReceived: number | null;
  framesDecoded: number | null;
  jitterMs: number | null;
  lostPackets: number | null;
  path: string;
  rttMs: number | null;
}

export interface PreviousInboundBytes {
  bytes: number | null;
  id: string;
  timestamp: number;
}

interface InboundVideoStats extends RTCStats {
  bytesReceived?: number;
  packetsReceived?: number;
  framesDecoded?: number;
  framesPerSecond?: number;
  jitter?: number;
  kind?: string;
  mediaType?: string;
  packetsLost?: number;
}

interface CandidatePairStats extends RTCStats {
  currentRoundTripTime?: number;
  localCandidateId?: string;
  nominated?: boolean;
  remoteCandidateId?: string;
  selected?: boolean;
  state?: string;
}

interface StreamStatsRecord extends CandidatePairStats {
  candidateType?: string;
  kind?: string;
  mediaType?: string;
}

function nonnegative(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

export function readStreamQuality(
  report: RTCStatsReport,
  prior: PreviousInboundBytes | null,
): { previous: PreviousInboundBytes; quality: StreamQuality } | null {
  const inboundReports: InboundVideoStats[] = [];
  const pairs: CandidatePairStats[] = [];
  report.forEach((rawStat) => {
    const stat = rawStat as unknown as StreamStatsRecord;
    if (
      stat.type === 'inbound-rtp' &&
      (stat.kind === 'video' || stat.mediaType === 'video')
    ) {
      inboundReports.push(stat);
    }
    if (
      stat.type === 'candidate-pair' &&
      stat.state === 'succeeded' &&
      (stat.nominated || stat.selected)
    ) {
      pairs.push(stat);
    }
  });
  const [inbound] = inboundReports;
  if (!inbound || inboundReports.length !== 1) return null;
  const selectedPair = pairs.length === 1 ? pairs[0] : undefined;
  const bytes = nonnegative(inbound.bytesReceived);

  const bitrateKbps =
    prior &&
    prior.id === inbound.id &&
    prior.bytes !== null &&
    bytes !== null &&
    bytes >= prior.bytes &&
    inbound.timestamp > prior.timestamp
      ? Math.max(
          0,
          Math.round(
            ((bytes - prior.bytes) * 8) / (inbound.timestamp - prior.timestamp),
          ),
        )
      : null;
  const remote = selectedPair?.remoteCandidateId
    ? (report.get(selectedPair.remoteCandidateId) as unknown as
        StreamStatsRecord | undefined)
    : undefined;
  const local = selectedPair?.localCandidateId
    ? (report.get(selectedPair.localCandidateId) as unknown as
        StreamStatsRecord | undefined)
    : undefined;

  const fps = nonnegative(inbound.framesPerSecond);
  const jitter = nonnegative(inbound.jitter);
  const rtt = nonnegative(selectedPair?.currentRoundTripTime);
  return {
    previous: {
      bytes,
      id: inbound.id,
      timestamp: inbound.timestamp,
    },
    quality: {
      bitrateKbps,
      fps: fps === null ? null : Math.round(fps),
      packetsReceived: nonnegative(inbound.packetsReceived),
      framesDecoded: nonnegative(inbound.framesDecoded),
      jitterMs: jitter === null ? null : Math.round(jitter * 1_000),
      lostPackets:
        typeof inbound.packetsLost === 'number' &&
        Number.isFinite(inbound.packetsLost)
          ? inbound.packetsLost
          : null,
      path:
        remote?.candidateType === 'relay' || local?.candidateType === 'relay'
          ? 'TURN relay'
          : remote && local
            ? 'Direct'
            : 'Checking connection',
      rttMs: rtt === null ? null : Math.round(rtt * 1_000),
    },
  };
}
