/* global window, document, RTCPeerConnection, MediaStream */
// Local synthetic RTSP-to-WebRTC transport qualification. No camera, provider,
// network discovery, recording, microphone, or Beacon account is used.
// Run from the repository root with MEDIAMTX_PATH pointing to v1.23.0.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const mediamtx = process.env.MEDIAMTX_PATH;
const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
assert.ok(
  mediamtx && path.isAbsolute(mediamtx) && fs.statSync(mediamtx).isFile(),
  'Provide a local MediaMTX v1.23.0 binary via MEDIAMTX_PATH',
);
assert.match(
  execFileSync(mediamtx, ['--version'], { encoding: 'utf8', timeout: 5000 }),
  /(?:^|\s)v?1\.23\.0(?:\s|$)/,
);
const basePort = Number(process.env.BEACON_RTSP_QA_BASE_PORT || 55600);
assert.ok(Number.isInteger(basePort) && basePort >= 1024 && basePort <= 65530);
const host = '127.0.0.1';
const rtspPort = basePort,
  whepPort = basePort + 1,
  icePort = basePort + 2,
  pagePort = basePort + 3;
const origin = `http://${host}:${whepPort}`;
const pageOrigin = `http://${host}:${pagePort}`;
const password = () => randomBytes(20).toString('hex');
const pub = password(),
  pull = password(),
  view = password();
const credential = (user, secret) =>
  `Basic ${Buffer.from(`${user}:${secret}`).toString('base64')}`;
const headers = (auth) => ({
  'content-type': 'application/sdp',
  ...(auth ? { authorization: auth } : {}),
});
const publisherAuth = credential('foxpub', pub),
  viewerAuth = credential('foxview', view);
const labRoot = path.resolve('.beacon-dev');
fs.mkdirSync(labRoot, { recursive: true });
const lab = fs.mkdtempSync(path.join(labRoot, 'rtsp-lab-'));
const config = path.join(lab, 'fixture.yml');
const results = [];
const proc = [];
let browser, session, server;

function run(exe, args) {
  const child = spawn(exe, args, {
    windowsHide: true,
    cwd: lab,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output = { text: '' };
  for (const s of [child.stdout, child.stderr])
    s.on('data', (b) => {
      output.text = (output.text + b).slice(-200_000);
    });
  let error;
  child.on('error', (e) => {
    error = e;
  });
  const entry = {
    child,
    output,
    failed: () => error || child.exitCode !== null,
  };
  proc.push(entry);
  return entry;
}
async function waitFor(predicate, label, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await predicate()) return;
    await delay(100);
  }
  throw new Error(label);
}
async function portFree(port) {
  const s = net.createServer();
  await new Promise((resolve, reject) => {
    s.once('error', reject);
    s.listen(port, host, resolve);
  });
  await new Promise((resolve) => s.close(resolve));
}
const request = (url, options) =>
  fetch(url, { ...options, signal: AbortSignal.timeout(20000) });
try {
  for (const port of [rtspPort, whepPort, pagePort]) await portFree(port);
  fs.writeFileSync(
    config,
    `logLevel: info
logDestinations: [stdout]
authMethod: internal
authInternalUsers:
  - user: foxpub
    pass: ${pub}
    permissions:
      - action: publish
        path: camera-fixture
  - user: foxpull
    pass: ${pull}
    permissions:
      - action: read
        path: camera-fixture
  - user: foxview
    pass: ${view}
    permissions:
      - action: read
        path: bridge-fixture
api: false
metrics: false
pprof: false
playback: false
rtsp: true
rtspTransports: [tcp]
rtspAddress: ${host}:${rtspPort}
rtspAuthMethods: [digest]
rtmp: false
hls: false
srt: false
moq: false
webrtc: true
webrtcAddress: ${host}:${whepPort}
webrtcLocalUDPAddress: ${host}:${icePort}
webrtcIPsFromInterfaces: false
webrtcAdditionalHosts: [${host}]
webrtcICEServers2: []
webrtcAllowOrigins: [${pageOrigin}]
paths:
  camera-fixture:
    source: publisher
    record: false
  bridge-fixture:
    source: rtsp://foxpull:${pull}@${host}:${rtspPort}/camera-fixture
    rtspTransport: tcp
    sourceOnDemand: true
    sourceOnDemandCloseAfter: 1s
    sourceOnDemandStartTimeout: 10s
    record: false
`,
  );
  const bridge = run(mediamtx, [config]);
  await waitFor(
    () =>
      !bridge.failed() &&
      /\[WebRTC\].*started with listeners on 127\.0\.0\.1:/.test(
        bridge.output.text,
      ),
    'Loopback bridge did not start',
  );
  const publisher = run(ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostdin',
    '-re',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=640x360:rate=15',
    '-t',
    '120',
    '-an',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-tune',
    'zerolatency',
    '-profile:v',
    'baseline',
    '-pix_fmt',
    'yuv420p',
    '-g',
    '15',
    '-keyint_min',
    '15',
    '-bf',
    '0',
    '-f',
    'rtsp',
    '-rtsp_transport',
    'tcp',
    `rtsp://foxpub:${pub}@${host}:${rtspPort}/camera-fixture`,
  ]);
  await waitFor(
    () =>
      !publisher.failed() &&
      /is publishing to path 'camera-fixture'/.test(bridge.output.text),
    'Synthetic H.264 publisher not ready',
  );
  server = http.createServer((_, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(
      '<!doctype html><title>Local synthetic RTSP bridge test</title><video autoplay muted playsinline></video>',
    );
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(pagePort, host, resolve);
  });
  browser = await chromium.launch({
    headless: true,
    ...(process.env.BEACON_QA_EXECUTABLE
      ? { executablePath: process.env.BEACON_QA_EXECUTABLE }
      : { channel: process.env.BEACON_QA_CHANNEL || 'chrome' }),
    args: [
      '--disable-background-networking',
      '--disable-sync',
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
  const page = await browser.newPage();
  await page.route('**/*', (r) =>
    new URL(r.request().url()).origin === pageOrigin ? r.continue() : r.abort(),
  );
  await page.goto(pageOrigin);
  const offer = await page.evaluate(async () => {
    window.testPeer = new RTCPeerConnection({ iceServers: [] });
    const p = window.testPeer;
    p.addTransceiver('video', { direction: 'recvonly' });
    p.ontrack = (e) => {
      document.querySelector('video').srcObject =
        e.streams[0] || new MediaStream([e.track]);
    };
    await p.setLocalDescription(await p.createOffer());
    await new Promise((resolve) => {
      if (p.iceGatheringState === 'complete') resolve();
      else {
        p.addEventListener('icegatheringstatechange', () => {
          if (p.iceGatheringState === 'complete') resolve();
        });
        setTimeout(resolve, 2500);
      }
    });
    return p.localDescription.sdp;
  });
  for (const [label, stream, auth] of [
    ['anonymous', 'bridge-fixture', null],
    ['publisher cannot view bridge', 'bridge-fixture', publisherAuth],
    ['viewer cannot access source directly', 'camera-fixture', viewerAuth],
  ]) {
    const response = await request(`${origin}/${stream}/whep`, {
      method: 'POST',
      headers: headers(auth),
      body: offer,
    });
    assert.ok([401, 403].includes(response.status), `${label} was not denied`);
    results.push({ label, status: response.status });
  }
  const began = Date.now();
  const response = await request(`${origin}/bridge-fixture/whep`, {
    method: 'POST',
    headers: headers(viewerAuth),
    body: offer,
  });
  assert.equal(response.status, 201);
  const location = response.headers.get('location');
  assert.ok(location);
  session = new URL(location, origin);
  assert.equal(session.origin, origin);
  assert.ok(session.pathname.startsWith('/bridge-fixture/whep/'));
  const answer = await response.text();
  await page.evaluate(
    async (sdp) =>
      window.testPeer.setRemoteDescription({ type: 'answer', sdp }),
    answer,
  );
  await page.waitForFunction(
    () => {
      const v = document.querySelector('video');
      return (
        v.videoWidth > 0 && v.getVideoPlaybackQuality().totalVideoFrames >= 15
      );
    },
    undefined,
    { timeout: 18000 },
  );
  const media = await page.evaluate(async () => {
    const p = window.testPeer,
      s = await p.getStats();
    let video = null;
    for (const n of s.values()) {
      if (n.type === 'inbound-rtp' && n.kind === 'video') {
        const c = s.get(n.codecId);
        video = {
          codec: c?.mimeType,
          frames: n.framesDecoded,
          bytes: n.bytesReceived,
          packetsLost: n.packetsLost,
        };
      }
    }
    const v = document.querySelector('video');
    return {
      connection: p.connectionState,
      video,
      width: v.videoWidth,
      height: v.videoHeight,
      presented: v.getVideoPlaybackQuality().totalVideoFrames,
      audioTracks: v.srcObject?.getAudioTracks().length,
    };
  });
  assert.equal(media.connection, 'connected');
  assert.match(media.video.codec, /H264/i);
  assert.equal(media.audioTracks, 0);
  results.push({
    label: 'decoded H.264',
    elapsedMs: Date.now() - began,
    ...media,
  });
  const end = await request(session, {
    method: 'DELETE',
    headers: { authorization: viewerAuth },
  });
  assert.ok([200, 204].includes(end.status));
  session = null;
  await page.evaluate(() => {
    window.testPeer.close();
    document.querySelector('video').srcObject = null;
  });
  await waitFor(
    () =>
      /\[path bridge-fixture\].*\[RTSP source\].*stopped/.test(
        bridge.output.text,
      ),
    'On-demand RTSP pull did not stop after its last viewer',
    6000,
  );
  assert.match(
    bridge.output.text,
    /\[path bridge-fixture\].*\[RTSP source\].*started/,
  );
  results.push({ label: 'last viewer removed; on-demand source stopped' });
  console.log(JSON.stringify({ passed: true, results }, null, 2));
} catch (error) {
  // Generated fixture secrets must not appear in error output.
  for (const { output } of proc) {
    let diagnostic = output.text;
    for (const secret of [pub, pull, view, publisherAuth, viewerAuth])
      diagnostic = diagnostic.replaceAll(secret, '[redacted]');
    console.error(diagnostic.split('\n').slice(-8).join('\n'));
  }
  throw error;
} finally {
  if (session)
    await request(session, {
      method: 'DELETE',
      headers: { authorization: viewerAuth },
    }).catch(() => {});
  await browser?.close().catch(() => {});
  if (server?.listening) {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
  for (const { child } of proc.reverse())
    if (child.exitCode === null) {
      child.kill();
      await Promise.race([
        new Promise((r) => child.once('exit', r)),
        delay(2000),
      ]);
    }
  if (fs.existsSync(config)) fs.unlinkSync(config);
  fs.rmdirSync(lab);
}
