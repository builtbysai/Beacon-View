type ProducerProgress =
  | 'Waking camera'
  | 'Source ready'
  | 'Offer sent'
  | 'Answer received'
  | 'Transport connected'
  | 'Encoder stats unavailable'
  | 'Video encoding'
  | 'Waiting for encoded frames'
  | 'Connection closed';
type ProducerState =
  'offline' | 'reconnecting' | 'waiting' | 'streaming' | 'error';

interface ViewerReady {
  canListen: boolean;
  connectionId: string;
  iceServers: RTCIceServer[];
  iceTransportPolicy: RTCIceTransportPolicy;
  type: 'viewer-ready';
}

type ProducerMessage =
  | ViewerReady
  | { connectionId: string; sdp: string; type: 'answer' }
  | {
      candidate: RTCIceCandidateInit;
      connectionId: string;
      type: 'ice';
    }
  | { code: string; connectionId?: string; type: 'peer-left' | 'error' }
  | {
      connectionId: string;
      iceServers: RTCIceServer[];
      type: 'ice-restart';
    }
  | { cameraId: string; type: 'switch-source' }
  | { active: boolean; connectionId: string; type: 'talk-state' }
  | { supportsCameraStop?: boolean; type: 'device-ready' };

/** A ready stream (always-on camera), or a function that turns the camera on
 * when the first viewer arrives (standby camera). The function is called for
 * every new viewer, so it must return the already-open stream if there is
 * one. */
type StreamSource = MediaStream | (() => Promise<MediaStream>);

function producerUrl(cameraId: string): string {
  const url = new URL('/api/signaling', window.location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('role', 'producer');
  url.searchParams.set('cameraId', cameraId);
  return url.toString();
}

export class BrowserProducer {
  // Trickle ICE can arrive before the viewer answer, including during a
  // restart when remoteDescription still belongs to the previous exchange.
  readonly #waitingForAnswer = new WeakMap<
    RTCPeerConnection,
    RTCIceCandidateInit[]
  >();
  readonly #peers = new Map<string, RTCPeerConnection>();
  /** Talk audio from each viewer, muted until the server grants that viewer
   * the single talk floor (ADR 0015). */
  readonly #talkAudio = new Map<string, HTMLAudioElement>();
  readonly #talking = new Set<string>();
  #socket: WebSocket | null = null;
  #stopped = true;
  #retry = 0;
  #timer: number | null = null;
  #generation = 0;
  #supportsCameraStop = false;

  readonly #sampling = new Map<RTCPeerConnection, number>();
  #stopSample(peer: RTCPeerConnection) {
    const timer = this.#sampling.get(peer);
    if (timer !== undefined) window.clearTimeout(timer);
    this.#sampling.delete(peer);
  }

  readonly #pending = new Map<string, symbol>();

  constructor(
    private readonly cameraId: string,
    private readonly source: StreamSource,
    private readonly onState: (
      state: ProducerState,
      viewerCount: number,
      retryCount: number,
    ) => void,
    private readonly onSourceSwitch: (cameraId: string) => void = () =>
      undefined,
    private readonly onWakeError: (error: unknown) => void = () => undefined,
    /** Someone is (or stopped) talking through this camera. Camera Mode
     * shows it, so incoming audio is never silent to the person here. */
    private readonly onTalking: (talking: boolean) => void = () => undefined,
    private readonly onProgress?: (
      stage: ProducerProgress,
      encoded?: number,
      sent?: number,
    ) => void,
  ) {}

  start(): void {
    if (!this.#stopped) return;
    this.#stopped = false;
    this.#connect();
  }

  stop(reason: 'user-stop' | 'cleanup' = 'cleanup'): void {
    this.#stopped = true;
    this.#generation += 1;
    if (this.#timer !== null) window.clearTimeout(this.#timer);
    this.#timer = null;
    // Only the explicit Stop button may assert intent. An older server has
    // no capability flag, so keep its existing per-peer disconnect behavior.
    const notifyStop = reason === 'user-stop' && this.#supportsCameraStop;
    try {
      if (notifyStop) this.#send({ type: 'device-stopped' });
      else
        for (const connectionId of this.#peers.keys())
          this.#send({ connectionId, type: 'disconnect' });
    } catch {
      // The connection may have failed while stopping. Never delay local
      // capture teardown or claim the server received a message it did not.
    }
    for (const [connectionId, peer] of this.#peers) {
      this.#stopSample(peer);
      peer.close();
      this.#dropTalk(connectionId);
    }
    this.#clearTalk();
    this.#pending.clear();
    this.#peers.clear();
    for (const key of this.#sampling.keys()) this.#stopSample(key);
    this.#socket?.close(1000, 'Camera mode stopped');
    this.#socket = null;
    this.onState('offline', 0, this.#retry);
  }

  #connect(): void {
    if (this.#stopped || this.#socket) return;
    const generation = ++this.#generation;
    this.#supportsCameraStop = false;
    this.onState(
      this.#retry === 0 ? 'waiting' : 'reconnecting',
      this.#peers.size,
      this.#retry,
    );
    const socket = new WebSocket(producerUrl(this.cameraId));
    this.#socket = socket;
    const current = () =>
      this.#socket === socket && generation === this.#generation;
    socket.onopen = () => {
      if (!current()) return;
      this.#retry = 0;
      this.onState('waiting', this.#peers.size, 0);
    };
    socket.onmessage = (event) => {
      if (!current() || typeof event.data !== 'string') return;
      void this.#handle(JSON.parse(event.data) as ProducerMessage).catch(() => {
        if (current()) this.#reconnect('error');
      });
    };
    socket.onerror = () => {
      if (current()) this.#reconnect('reconnecting');
    };
    socket.onclose = (event) => {
      if (!current()) return;
      if (event.code === 4003) {
        this.#stopped = true;
        this.#generation += 1;
        this.#socket = null;
        for (const peer of this.#peers.values()) peer.close();
        this.#clearTalk();
        this.#pending.clear();
        this.#peers.clear();
        for (const key of this.#sampling.keys()) this.#stopSample(key);
        this.onState('error', 0, this.#retry);
        return;
      }
      this.#reconnect('reconnecting');
    };
  }

  async #handle(message: ProducerMessage): Promise<void> {
    if (message.type === 'device-ready') {
      this.#supportsCameraStop = message.supportsCameraStop === true;
      return;
    }
    if (message.type === 'viewer-ready') {
      const generation = this.#generation;
      const id = message.connectionId;
      if (this.#pending.has(id) || this.#peers.has(id)) return;
      const ticket = Symbol();
      this.#pending.set(id, ticket);
      this.onProgress?.('Waking camera');
      const pending = () =>
        generation === this.#generation && this.#pending.get(id) === ticket;
      let stream: MediaStream;
      try {
        stream =
          typeof this.source === 'function' ? await this.source() : this.source;
      } catch (error) {
        if (!pending()) return;
        this.#pending.delete(id);
        // The camera could not turn on (busy, unplugged, or permission
        // revoked). End just this viewer's attempt; the camera stays
        // connected and on standby for the next one.
        this.#send({ connectionId: message.connectionId, type: 'disconnect' });
        this.onWakeError(error);
        this.#notifyIdle();
        return;
      }
      // Turning the camera on takes a moment; the socket may have closed or
      // reconnected meanwhile, which makes this connection ID stale.
      if (!pending()) {
        // The owner installs the stream before its wake promise resolves.
        // Recheck standby even when peer-left arrived before installation.
        this.#notifyIdle();
        return;
      }
      this.#pending.delete(id);
      const peer = new RTCPeerConnection({
        iceServers: message.iceServers,
        iceTransportPolicy: message.iceTransportPolicy,
      });
      this.#peers.set(message.connectionId, peer);
      this.onProgress?.('Source ready');
      this.#waitingForAnswer.set(peer, []);
      const live = () =>
        generation === this.#generation && this.#peers.get(id) === peer;
      for (const track of stream.getVideoTracks()) {
        peer.addTrack(track, stream);
      }
      // Always negotiate one audio section so the viewer can Talk. It carries
      // this camera's sound only when the camera shares it and the viewer
      // may Listen; otherwise it only receives.
      const audioTrack = message.canListen
        ? stream.getAudioTracks()[0]
        : undefined;
      if (audioTrack)
        peer.addTransceiver(audioTrack, {
          direction: 'sendrecv',
          streams: [stream],
        });
      else peer.addTransceiver('audio', { direction: 'recvonly' });
      peer.ontrack = (event) => {
        if (!live()) return;
        if (event.track.kind === 'audio')
          this.#playTalk(message.connectionId, event.track);
      };
      peer.onicecandidate = (event) => {
        if (!live()) return;
        if (!event.candidate) return;
        this.#send({
          candidate: event.candidate.toJSON(),
          connectionId: message.connectionId,
          type: 'ice',
        });
      };
      peer.onconnectionstatechange = () => {
        if (!live()) return;
        if (peer.connectionState === 'connected') {
          this.onProgress?.('Transport connected');
          if (
            this.onProgress &&
            typeof peer.getStats === 'function' &&
            !this.#sampling.has(peer)
          ) {
            let samples = 0;
            const check = async () => {
              if (!live() || peer.connectionState !== 'connected') return;
              try {
                const report = await peer.getStats();
                if (!live() || peer.connectionState !== 'connected') return;
                let encoded: number | undefined, sent: number | undefined;
                report.forEach((entry) => {
                  const row = entry as {
                    type?: string;
                    kind?: string;
                    mediaType?: string;
                    framesEncoded?: number;
                    framesSent?: number;
                  };
                  if (
                    row.type !== 'outbound-rtp' ||
                    (row.kind ?? row.mediaType) !== 'video'
                  )
                    return;
                  if (
                    Number.isSafeInteger(row.framesEncoded) &&
                    (row.framesEncoded ?? -1) >= 0
                  )
                    encoded = (encoded ?? 0) + (row.framesEncoded ?? 0);
                  if (
                    Number.isSafeInteger(row.framesSent) &&
                    (row.framesSent ?? -1) >= 0
                  )
                    sent = (sent ?? 0) + (row.framesSent ?? 0);
                });
                this.onProgress?.(
                  encoded === undefined
                    ? 'Encoder stats unavailable'
                    : encoded
                      ? 'Video encoding'
                      : 'Waiting for encoded frames',
                  encoded,
                  sent,
                );
              } catch {
                /* Stats may be unavailable on older browsers. */
              }
              if (live() && ++samples < 5)
                this.#sampling.set(
                  peer,
                  window.setTimeout(() => void check(), 2000),
                );
            };
            this.#sampling.set(
              peer,
              window.setTimeout(() => void check(), 500),
            );
          }
          this.#send({
            connectionId: message.connectionId,
            type: 'connected',
          });
          this.onState('streaming', this.#peers.size, this.#retry);
        } else if (
          peer.connectionState === 'failed' ||
          peer.connectionState === 'closed'
        ) {
          this.#closePeer(message.connectionId);
        }
      };
      const offer = await peer.createOffer();
      if (!live()) return;
      await peer.setLocalDescription(offer);
      if (!live()) return;
      this.#send({
        connectionId: message.connectionId,
        sdp: offer.sdp,
        type: 'offer',
      });
      this.onProgress?.('Offer sent');
      return;
    }
    if (message.type === 'ice-restart') {
      // The viewer's network changed or its relay credentials ran out: use the
      // fresh servers and offer again with new ICE credentials (V21, V65).
      const peer = this.#peers.get(message.connectionId);
      if (!peer) return;
      this.#waitingForAnswer.set(peer, []);
      const live = () => this.#peers.get(message.connectionId) === peer;
      peer.setConfiguration({
        ...peer.getConfiguration(),
        iceServers: message.iceServers,
      });
      const offer = await peer.createOffer({ iceRestart: true });
      if (!live()) return;
      await peer.setLocalDescription(offer);
      if (!live()) return;
      this.#send({
        connectionId: message.connectionId,
        sdp: offer.sdp,
        type: 'offer',
      });
      return;
    }
    if (message.type === 'answer' || message.type === 'ice') {
      const id = message.connectionId;
      const peer = this.#peers.get(id);
      if (!peer) return;
      const queue = this.#waitingForAnswer.get(peer);
      try {
        if (message.type === 'ice') {
          if (queue) {
            if (queue.length >= 128) {
              this.#send({ connectionId: id, type: 'disconnect' });
              this.#closePeer(id);
              return;
            }
            queue.push(message.candidate);
          } else await peer.addIceCandidate(message.candidate);
          return;
        }
        if (!queue) return;
        await peer.setRemoteDescription({ sdp: message.sdp, type: 'answer' });
        if (
          this.#peers.get(id) !== peer ||
          this.#waitingForAnswer.get(peer) !== queue
        )
          return;
        this.#waitingForAnswer.delete(peer);
        this.onProgress?.('Answer received');
        for (const candidate of queue) await peer.addIceCandidate(candidate);
      } catch {
        // A failed negotiation belongs to this viewer, not the entire host.
        if (
          this.#peers.get(id) === peer &&
          (!this.#waitingForAnswer.has(peer) ||
            this.#waitingForAnswer.get(peer) === queue)
        ) {
          this.#send({ connectionId: id, type: 'disconnect' });
          this.#closePeer(id);
        }
      }
      return;
    }
    if (message.type === 'peer-left' && message.connectionId) {
      this.#closePeer(message.connectionId);
      return;
    }
    if (message.type === 'switch-source') {
      this.onSourceSwitch(message.cameraId);
      return;
    }
    if (message.type === 'talk-state') {
      this.#setTalking(message.connectionId, message.active);
    }
  }

  #playTalk(connectionId: string, track: MediaStreamTrack): void {
    this.#talkAudio.get(connectionId)?.remove();
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.muted = !this.#talking.has(connectionId);
    audio.srcObject = new MediaStream([track]);
    this.#talkAudio.set(connectionId, audio);
    void Promise.resolve(audio.play()).catch(() => undefined);
  }

  #setTalking(connectionId: string, active: boolean): void {
    const wasTalking = this.#talking.size > 0;
    if (active) this.#talking.add(connectionId);
    else this.#talking.delete(connectionId);
    const audio = this.#talkAudio.get(connectionId);
    if (audio) {
      audio.muted = !active;
      if (active) void Promise.resolve(audio.play()).catch(() => undefined);
    }
    if (wasTalking !== this.#talking.size > 0)
      this.onTalking(this.#talking.size > 0);
  }

  #clearTalk(): void {
    for (const id of new Set([...this.#talking, ...this.#talkAudio.keys()])) {
      this.#dropTalk(id);
    }
  }

  #notifyIdle(): void {
    if (!this.#stopped && !this.#pending.size && !this.#peers.size)
      this.onState('waiting', 0, this.#retry);
  }

  #dropTalk(connectionId: string): void {
    this.#setTalking(connectionId, false);
    const audio = this.#talkAudio.get(connectionId);
    if (audio) {
      audio.muted = true;
      audio.srcObject = null;
    }
    this.#talkAudio.delete(connectionId);
  }

  #closePeer(connectionId: string): void {
    this.#pending.delete(connectionId);
    const peer = this.#peers.get(connectionId);
    this.#peers.delete(connectionId);
    if (peer) this.onProgress?.('Connection closed');
    if (peer) this.#stopSample(peer);
    peer?.close();
    this.#dropTalk(connectionId);
    if (!this.#peers.size && this.#pending.size) return;
    this.onState(
      this.#peers.size > 0 ? 'streaming' : 'waiting',
      this.#peers.size,
      this.#retry,
    );
  }

  #reconnect(state: ProducerState): void {
    if (this.#stopped || this.#timer !== null) return;
    this.#generation += 1;
    const socket = this.#socket;
    this.#socket = null;
    if (socket) {
      socket.onclose = null;
      socket.onerror = null;
      socket.close();
    }
    for (const [connectionId, peer] of this.#peers) {
      this.#stopSample(peer);
      peer.close();
      this.#dropTalk(connectionId);
    }
    this.#clearTalk();
    this.#pending.clear();
    this.#peers.clear();
    for (const key of this.#sampling.keys()) this.#stopSample(key);
    const attempt = this.#retry++;
    const delay = Math.min(1_000 * 2 ** Math.min(attempt, 4), 16_000);
    this.onState(state, 0, this.#retry);
    this.#timer = window.setTimeout(() => {
      this.#timer = null;
      this.#connect();
    }, delay);
  }

  #send(message: object): void {
    if (this.#socket?.readyState === WebSocket.OPEN) {
      this.#socket.send(JSON.stringify(message));
    }
  }
}
