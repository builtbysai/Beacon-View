type ProducerState =
  'offline' | 'reconnecting' | 'waiting' | 'streaming' | 'error';

interface ViewerReady {
  guestRemainingMs?: number;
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
  readonly #deadlines = new Map<string, ReturnType<typeof setTimeout>>();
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
    this.#closeAll();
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
    socket.onopen = () => {
      if (generation !== this.#generation) return;
      this.#retry = 0;
      this.onState('waiting', this.#peers.size, 0);
    };
    socket.onmessage = (event) => {
      if (generation !== this.#generation || typeof event.data !== 'string')
        return;
      void this.#handle(JSON.parse(event.data) as ProducerMessage).catch(() => {
        if (generation === this.#generation) this.#reconnect('error');
      });
    };
    socket.onerror = () => {
      if (generation === this.#generation) this.#reconnect('reconnecting');
    };
    socket.onclose = (event) => {
      if (generation !== this.#generation) return;
      if (event.code === 4003) {
        this.#stopped = true;
        this.#generation += 1;
        this.#socket = null;
        this.#closeAll();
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
      const duration = message.guestRemainingMs;
      const started = performance.now();
      const wallStart = Date.now();
      // Some browser monotonic clocks pause during system sleep.
      const remaining = () =>
        (duration ?? 0) -
        Math.max(performance.now() - started, Date.now() - wallStart);
      if (
        duration !== undefined &&
        (!Number.isSafeInteger(duration) || duration <= 0)
      ) {
        this.#send({ connectionId: message.connectionId, type: 'disconnect' });
        return;
      }
      let stream: MediaStream;
      try {
        stream =
          typeof this.source === 'function' ? await this.source() : this.source;
      } catch (error) {
        // The camera could not turn on (busy, unplugged, or permission
        // revoked). End just this viewer's attempt; the camera stays
        // connected and on standby for the next one.
        this.#send({ connectionId: message.connectionId, type: 'disconnect' });
        this.onWakeError(error);
        return;
      }
      // Turning the camera on takes a moment; the socket may have closed or
      // reconnected meanwhile, which makes this connection ID stale.
      if (this.#stopped || generation !== this.#generation) return;
      if (duration !== undefined && remaining() <= 0) {
        this.#send({ connectionId: message.connectionId, type: 'disconnect' });
        return;
      }
      const peer = new RTCPeerConnection({
        iceServers: message.iceServers,
        iceTransportPolicy: message.iceTransportPolicy,
      });
      this.#peers.set(message.connectionId, peer);
      if (duration !== undefined) {
        const check = () => {
          if (this.#peers.get(message.connectionId) !== peer) return;
          const left = remaining();
          if (left <= 0) {
            this.#closePeer(message.connectionId);
            return;
          }
          this.#deadlines.set(
            message.connectionId,
            setTimeout(check, Math.min(30_000, Math.ceil(left))),
          );
        };
        check();
        if (!this.#peers.has(message.connectionId)) return;
      }
      this.#waitingForAnswer.set(peer, []);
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
        if (
          this.#peers.get(message.connectionId) === peer &&
          event.track.kind === 'audio'
        )
          this.#playTalk(message.connectionId, event.track);
      };
      peer.onicecandidate = (event) => {
        if (!event.candidate) return;
        this.#send({
          candidate: event.candidate.toJSON(),
          connectionId: message.connectionId,
          type: 'ice',
        });
      };
      peer.onconnectionstatechange = () => {
        if (this.#peers.get(message.connectionId) !== peer) return;
        if (peer.connectionState === 'connected') {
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
      await this.#offer(message.connectionId, peer);
      return;
    }
    if (message.type === 'ice-restart') {
      // The viewer's network changed or its relay credentials ran out: use the
      // fresh servers and offer again with new ICE credentials (V21, V65).
      const peer = this.#peers.get(message.connectionId);
      if (!peer) return;
      this.#waitingForAnswer.set(peer, []);
      peer.setConfiguration({
        ...peer.getConfiguration(),
        iceServers: message.iceServers,
      });
      await this.#offer(message.connectionId, peer, { iceRestart: true });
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
      if (this.#peers.has(message.connectionId))
        this.#setTalking(message.connectionId, message.active);
    }
  }

  async #offer(
    connectionId: string,
    peer: RTCPeerConnection,
    options?: RTCOfferOptions,
  ): Promise<void> {
    try {
      const offer = await peer.createOffer(options);
      if (this.#peers.get(connectionId) !== peer) return;
      await peer.setLocalDescription(offer);
      if (this.#peers.get(connectionId) !== peer) return;
      this.#send({ connectionId, sdp: offer.sdp, type: 'offer' });
    } catch (error) {
      // Expiry can close a peer while native negotiation is pending.
      if (this.#peers.get(connectionId) === peer) throw error;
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

  #dropTalk(connectionId: string): void {
    this.#setTalking(connectionId, false);
    const audio = this.#talkAudio.get(connectionId);
    if (audio) {
      audio.muted = true;
      audio.srcObject = null;
    }
    this.#talkAudio.delete(connectionId);
  }

  #closeAll(): void {
    for (const [id, peer] of this.#peers) {
      peer.close();
      this.#dropTalk(id);
    }
    for (const timer of this.#deadlines.values()) clearTimeout(timer);
    this.#deadlines.clear();
    this.#peers.clear();
  }

  #closePeer(connectionId: string): void {
    this.#peers.get(connectionId)?.close();
    clearTimeout(this.#deadlines.get(connectionId));
    this.#deadlines.delete(connectionId);
    this.#peers.delete(connectionId);
    this.#dropTalk(connectionId);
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
    this.#closeAll();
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
