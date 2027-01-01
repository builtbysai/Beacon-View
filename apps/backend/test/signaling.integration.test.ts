import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';

import { buildApp } from '../src/app.js';
import type { AppConfig } from '../src/config.js';
import { hashSecret } from '../src/security.js';
import {
  DEVICE_REGISTRATION_RATE_LIMITED,
  PostgresStore,
  type AccessHistoryRecord,
} from '../src/store.js';
import { resetTestDatabase, testDatabaseUrl } from './test-database.js';

const databaseUrl = testDatabaseUrl();
const store = databaseUrl ? new PostgresStore(databaseUrl) : null;
const config: AppConfig | null = databaseUrl
  ? {
      DATABASE_URL: databaseUrl,
      HOST: '127.0.0.1',
      LOG_LEVEL: 'silent',
      NODE_ENV: 'test',
      PORT: 3000,
      SESSION_COOKIE_NAME: 'beacon_session',
      DEVICE_STUN_URL: 'stun:10.0.2.2:3478',
      DEVICE_TURN_URL: 'turn:10.0.2.2:3478',
      ALLOW_INSECURE_LOCAL_DEV: true,
      PUBLIC_BACKEND_ORIGIN: 'http://127.0.0.1:3000',
      SIGNALING_PUBLIC_URL: 'ws://127.0.0.1:3000/api/signaling',
      DEVICE_TURN_TCP_URL: 'turn:10.0.2.2:3478?transport=tcp',
      TURN_CREDENTIAL_TTL_SECONDS: 600,
      TURN_SHARED_SECRET: 'test-shared-secret-with-at-least-32-bytes',
      VIEWER_STUN_URL: 'stun:127.0.0.1:3478',
      VIEWER_TURN_URL: 'turn:127.0.0.1:3478',
      VIEWER_TURN_TCP_URL: 'turn:127.0.0.1:3478?transport=tcp',
      ICE_TRANSPORT_POLICY: 'all',
      WEB_ORIGIN: 'http://127.0.0.1:5173',
    }
  : null;
const app = store && config ? buildApp(config, store) : null;
let baseUrl = '';

function nextMessage(
  socket: WebSocket,
  label = 'signaling message',
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Message timeout: ${label}`)),
      2_000,
    );
    socket.once('message', (data) => {
      clearTimeout(timer);
      const text = Array.isArray(data)
        ? Buffer.concat(data).toString('utf8')
        : data instanceof ArrayBuffer
          ? Buffer.from(data).toString('utf8')
          : Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString(
              'utf8',
            );
      resolve(JSON.parse(text) as Record<string, unknown>);
    });
  });
}

function nextClose(socket: WebSocket): Promise<number> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Close timeout')), 2_000);
    socket.once('close', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

/** A rejected viewer's socket closes (synchronously, inside the signaling
 * hub) slightly before the route handler's own `await store.audit(...)`
 * for that same rejection resolves, so a client-side close is not proof
 * the audit row has landed yet. Poll briefly instead of asserting right
 * after close. */
async function waitForCondition(
  check: () => Promise<boolean>,
  label: string,
): Promise<void> {
  const deadline = Date.now() + 2_000;
  for (;;) {
    if (await check()) return;
    if (Date.now() > deadline) throw new Error(`Timed out waiting: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function connect(query: string, headers: Record<string, string>): WebSocket {
  return new WebSocket(`${baseUrl}/api/signaling?${query}`, { headers });
}

describe.skipIf(!app || !store)('authorized WebSocket signaling', () => {
  beforeAll(async () => {
    await app!.listen({ host: '127.0.0.1', port: 0 });
    const address = app!.server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected TCP server address');
    }
    baseUrl = `ws://127.0.0.1:${address.port}`;
  });

  beforeEach(async () => {
    await resetTestDatabase(store!.pool);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('authorizes owner and device, routes SDP/ICE, isolates households, and cleans up', async () => {
    const owner = await store!.createAccount(
      'owner@example.com',
      'irrelevant-test-hash',
      '127.0.0.1',
    );
    const deviceCredential = 'device-secret';
    const code = 'ABCDEFGH23';
    await store!.createPairingCode(
      owner.householdId,
      hashSecret(code),
      new Date(Date.now() + 60_000),
    );
    const camera = await store!.redeemPairingCode({
      codeHash: hashSecret(code),
      credentialHash: hashSecret(deviceCredential),
      installationId: randomUUID(),
      ipAddress: '127.0.0.1',
      name: 'Android Camera',
      now: new Date(),
    });
    if (!camera || camera === DEVICE_REGISTRATION_RATE_LIMITED) {
      throw new Error('Camera setup failed');
    }
    const sessionToken = 'viewer-session';
    await store!.createSession({
      absoluteExpiresAt: new Date(Date.now() + 60_000),
      csrfHash: hashSecret('csrf'),
      idleExpiresAt: new Date(Date.now() + 60_000),
      tokenHash: hashSecret(sessionToken),
      userId: owner.id,
    });

    const device = connect(`role=device&cameraId=${camera.publicCameraId}`, {
      Authorization: `Bearer ${deviceCredential}`,
    });
    expect(await nextMessage(device, 'device ready')).toEqual({
      supportsCameraStop: true,
      type: 'device-ready',
    });

    const viewer = connect(`role=viewer&cameraId=${camera.publicCameraId}`, {
      Cookie: `beacon_session=${sessionToken}`,
      Origin: config!.WEB_ORIGIN,
    });
    const [viewerReady, deviceReady] = await Promise.all([
      nextMessage(viewer, 'viewer ready'),
      nextMessage(device, 'viewer admission on device'),
    ]);
    expect(viewerReady).toMatchObject({ type: 'ready' });
    expect(deviceReady).toMatchObject({ type: 'viewer-ready' });
    expect(viewerReady).not.toHaveProperty('householdId');
    expect(viewerReady).toMatchObject({ iceTransportPolicy: 'all' });
    const serializedReady = JSON.stringify([viewerReady, deviceReady]);
    expect(serializedReady).not.toContain(config!.TURN_SHARED_SECRET);
    const viewerTurn = (
      viewerReady.iceServers as Array<{
        credential?: string;
        username?: string;
      }>
    ).find((server) => server.credential);
    const deviceTurn = (
      deviceReady.iceServers as Array<{
        credential?: string;
        username?: string;
      }>
    ).find((server) => server.credential);
    expect(viewerTurn?.username).toMatch(/^\d+:/);
    expect(viewerTurn?.credential).toBeTruthy();
    expect(deviceTurn?.username).toMatch(/^\d+:/);
    expect(deviceTurn?.credential).toBeTruthy();
    expect(deviceTurn?.username).not.toBe(viewerTurn?.username);
    const connectionId = viewerReady.connectionId as string;

    const forwardedOffer = nextMessage(viewer, 'offer');
    device.send(
      JSON.stringify({ connectionId, sdp: 'offer-sdp', type: 'offer' }),
    );
    expect(await forwardedOffer).toMatchObject({
      sdp: 'offer-sdp',
      type: 'offer',
    });
    const forwardedAnswer = nextMessage(device, 'answer');
    viewer.send(
      JSON.stringify({ connectionId, sdp: 'answer-sdp', type: 'answer' }),
    );
    expect(await forwardedAnswer).toMatchObject({
      sdp: 'answer-sdp',
      type: 'answer',
    });
    const forwardedIce = nextMessage(device, 'ICE');
    viewer.send(
      JSON.stringify({
        candidate: {
          candidate: 'candidate:1 1 udp 1 127.0.0.1 9 typ host',
          sdpMid: '0',
          sdpMLineIndex: 0,
        },
        connectionId,
        type: 'ice',
      }),
    );
    expect(await forwardedIce).toMatchObject({ type: 'ice' });

    const outsider = await store!.createAccount(
      'outsider@example.com',
      'irrelevant-test-hash',
      '127.0.0.1',
    );
    const outsiderToken = 'outsider-session';
    await store!.createSession({
      absoluteExpiresAt: new Date(Date.now() + 60_000),
      csrfHash: hashSecret('csrf'),
      idleExpiresAt: new Date(Date.now() + 60_000),
      tokenHash: hashSecret(outsiderToken),
      userId: outsider.id,
    });
    const unauthorized = connect(
      `role=viewer&cameraId=${camera.publicCameraId}`,
      {
        Cookie: `beacon_session=${outsiderToken}`,
        Origin: config!.WEB_ORIGIN,
      },
    );
    expect(await nextClose(unauthorized)).toBe(4003);

    viewer.send(JSON.stringify({ connectionId, type: 'disconnect' }));
    viewer.close();
    device.close();
  });

  it('admits a code-paired browser without a login and gives each side independent TURN credentials', async () => {
    const owner = await store!.createAccount(
      'paired@example.com',
      'fixture',
      '127.0.0.1',
    );
    const code = 'ABCDEFGH23';
    await store!.createPairingCode(
      owner.householdId,
      hashSecret(code),
      new Date(Date.now() + 60_000),
    );
    const pair = await app!.inject({
      method: 'POST',
      url: '/api/browser-devices/pair',
      headers: { origin: config!.WEB_ORIGIN },
      payload: {
        installationId: randomUUID(),
        name: 'Synthetic camera',
        pairingCode: code,
        sources: [
          {
            sourceKey: 'browser:webcam',
            name: 'Synthetic',
            facing: 'external',
          },
        ],
      },
    });
    expect(pair.statusCode).toBe(201);
    const cameraId = pair.json<{ cameras: { id: string }[] }>().cameras[0]!.id;
    const cookie = pair.cookies.find(
      (c) => c.name === 'beacon_browser_camera',
    )!;
    const device = connect(`role=producer&cameraId=${cameraId}`, {
      Cookie: cookie.name + '=' + cookie.value,
      Origin: config!.WEB_ORIGIN,
    });
    try {
      expect((await nextMessage(device, 'paired producer')).type).toBe(
        'device-ready',
      );
      const token = randomUUID();
      await store!.createSession({
        absoluteExpiresAt: new Date(Date.now() + 60000),
        csrfHash: hashSecret('csrf'),
        idleExpiresAt: new Date(Date.now() + 60000),
        tokenHash: hashSecret(token),
        userId: owner.id,
      });
      const viewer = connect(`role=viewer&cameraId=${cameraId}`, {
        Cookie: 'beacon_session=' + token,
        Origin: config!.WEB_ORIGIN,
      });
      try {
        const [ready, admitted] = await Promise.all([
          nextMessage(viewer, 'owner'),
          nextMessage(device, 'admission'),
        ]);
        expect(ready.type).toBe('ready');
        expect(admitted.type).toBe('viewer-ready');
        const users = [ready, admitted].map((message) => {
          const server = (
            message.iceServers as Array<{
              username?: string;
              credential?: string;
              urls: string[];
            }>
          ).find((server) => server.username);
          expect(Boolean(server?.credential)).toBe(true);
          expect(server?.urls).toHaveLength(2);
          return server!.username!;
        });
        expect(users[0] !== users[1]).toBe(true);
        for (const user of users)
          expect(
            Number(user.split(':')[0]) * 1000 - Date.now(),
          ).toBeGreaterThan(30000);

        const denied = nextMessage(viewer, 'viewer cannot stop a camera');
        viewer.send(JSON.stringify({ type: 'device-stopped' }));
        expect(await denied).toEqual({
          type: 'error',
          code: 'invalid_message',
        });
        const ended = nextMessage(viewer, 'camera stopped sharing');
        device.send(JSON.stringify({ type: 'device-stopped' }));
        expect(await ended).toEqual({
          type: 'peer-left',
          connectionId: ready.connectionId,
          code: 'camera_stopped',
        });

        const retry = connect(`role=viewer&cameraId=${cameraId}`, {
          Cookie: 'beacon_session=' + token,
          Origin: config!.WEB_ORIGIN,
        });
        const [notice, close] = await Promise.all([
          nextMessage(retry, 'recent confirmed stop'),
          nextClose(retry),
        ]);
        expect(notice).toEqual({ type: 'error', code: 'camera_stopped' });
        expect(close).toBe(4004);
      } finally {
        viewer.close();
      }
    } finally {
      device.close();
    }
  });

  it('accepts a native bearer viewer without a browser origin', async () => {
    const owner = await store!.createAccount(
      'native-viewer@example.com',
      'irrelevant-test-hash',
      '127.0.0.1',
    );
    const deviceCredential = 'native-viewer-device-secret';
    const code = 'NATIVEVIEW2';
    await store!.createPairingCode(
      owner.householdId,
      hashSecret(code),
      new Date(Date.now() + 60_000),
    );
    const camera = await store!.redeemPairingCode({
      codeHash: hashSecret(code),
      credentialHash: hashSecret(deviceCredential),
      installationId: randomUUID(),
      ipAddress: '127.0.0.1',
      name: 'Native Camera',
      now: new Date(),
    });
    if (!camera || camera === DEVICE_REGISTRATION_RATE_LIMITED) {
      throw new Error('Camera setup failed');
    }
    const sessionToken = 'native-viewer-session';
    await store!.createSession({
      absoluteExpiresAt: new Date(Date.now() + 60_000),
      csrfHash: hashSecret('csrf'),
      idleExpiresAt: new Date(Date.now() + 60_000),
      tokenHash: hashSecret(sessionToken),
      userId: owner.id,
    });

    const device = connect(`role=device&cameraId=${camera.publicCameraId}`, {
      Authorization: `Bearer ${deviceCredential}`,
    });
    await nextMessage(device, 'native device ready');
    const viewer = connect(`role=viewer&cameraId=${camera.publicCameraId}`, {
      Authorization: `Bearer ${sessionToken}`,
    });
    const [viewerReady, deviceReady] = await Promise.all([
      nextMessage(viewer, 'native viewer ready'),
      nextMessage(device, 'native viewer admission'),
    ]);
    expect(viewerReady).toMatchObject({ type: 'ready' });
    expect(deviceReady).toMatchObject({ type: 'viewer-ready' });

    viewer.close();
    device.close();
  });

  it('rejects expired viewer sessions and revoked device credentials', async () => {
    const expired = connect(`role=viewer&cameraId=${randomUUID()}`, {
      Cookie: 'beacon_session=expired',
      Origin: config!.WEB_ORIGIN,
    });
    expect(await nextClose(expired)).toBe(4003);

    const revoked = connect(`role=device&cameraId=${randomUUID()}`, {
      Authorization: 'Bearer revoked',
    });
    expect(await nextClose(revoked)).toBe(4003);
  });

  it('records the same viewer_session_id across repeated attempts by one viewer, so access-history can group them without guessing', async () => {
    const owner = await store!.createAccount(
      'grouping@example.com',
      'irrelevant-test-hash',
      '127.0.0.1',
    );
    const deviceCredential = 'grouping-device-secret';
    const code = 'GROUPING234';
    await store!.createPairingCode(
      owner.householdId,
      hashSecret(code),
      new Date(Date.now() + 60_000),
    );
    const camera = await store!.redeemPairingCode({
      codeHash: hashSecret(code),
      credentialHash: hashSecret(deviceCredential),
      installationId: randomUUID(),
      ipAddress: '127.0.0.1',
      name: 'Grouping Camera',
      now: new Date(),
    });
    if (!camera || camera === DEVICE_REGISTRATION_RATE_LIMITED) {
      throw new Error('Camera setup failed');
    }
    const sessionToken = 'grouping-viewer-session';
    await store!.createSession({
      absoluteExpiresAt: new Date(Date.now() + 60_000),
      csrfHash: hashSecret('csrf'),
      idleExpiresAt: new Date(Date.now() + 60_000),
      tokenHash: hashSecret(sessionToken),
      userId: owner.id,
    });

    // No device is connected, so both attempts are rejected as
    // camera-offline â€” the scenario the frontend's own automatic retry
    // loop produces when a camera briefly drops.
    const viewerSessionId = randomUUID();
    const attemptOne = connect(
      `role=viewer&cameraId=${camera.publicCameraId}&viewerSessionId=${viewerSessionId}`,
      { Cookie: `beacon_session=${sessionToken}`, Origin: config!.WEB_ORIGIN },
    );
    expect(await nextClose(attemptOne)).toBe(4004);
    const attemptTwo = connect(
      `role=viewer&cameraId=${camera.publicCameraId}&viewerSessionId=${viewerSessionId}`,
      { Cookie: `beacon_session=${sessionToken}`, Origin: config!.WEB_ORIGIN },
    );
    expect(await nextClose(attemptTwo)).toBe(4004);

    let forThisAttempt: AccessHistoryRecord[] = [];
    await waitForCondition(async () => {
      const history = (await store!.listAccessHistory(owner.householdId))
        .events;
      forThisAttempt = history.filter(
        (event) => event.viewerSessionId === viewerSessionId,
      );
      return forThisAttempt.length >= 2;
    }, 'both rejected attempts to be recorded');
    expect(forThisAttempt).toHaveLength(2);
    for (const event of forThisAttempt) {
      expect(event.success).toBe(false);
      expect(event.eventType).toBe('live_view_rejected');
      expect(event.metadata).toMatchObject({ reason: 'camera_offline' });
    }

    // A viewer connecting without an id (e.g. an older client) must not be
    // grouped with anyone else's attempts.
    const unlabeled = connect(`role=viewer&cameraId=${camera.publicCameraId}`, {
      Cookie: `beacon_session=${sessionToken}`,
      Origin: config!.WEB_ORIGIN,
    });
    expect(await nextClose(unlabeled)).toBe(4004);
    let unlabeledRows: AccessHistoryRecord[] = [];
    await waitForCondition(async () => {
      const refreshed = (await store!.listAccessHistory(owner.householdId))
        .events;
      unlabeledRows = refreshed.filter(
        (event) => event.viewerSessionId === null,
      );
      return unlabeledRows.length >= 1;
    }, 'the unlabeled attempt to be recorded');
    expect(unlabeledRows).toHaveLength(1);
  });

  it('bounds credential issuance across signed-in sessions and guest-link reconnects without revoking other views', async () => {
    const owner = await store!.createAccount(
      'turn-budget@example.com',
      'irrelevant-test-hash',
      '127.0.0.1',
    );
    async function cameraFixture(code: string) {
      const credential = `credential-${code}`;
      await store!.createPairingCode(
        owner.householdId,
        hashSecret(code),
        new Date(Date.now() + 60_000),
      );
      const camera = await store!.redeemPairingCode({
        codeHash: hashSecret(code),
        credentialHash: hashSecret(credential),
        installationId: randomUUID(),
        ipAddress: '127.0.0.1',
        name: 'Synthetic camera',
        now: new Date(),
      });
      if (!camera || camera === DEVICE_REGISTRATION_RATE_LIMITED)
        throw new Error('Camera setup failed');
      const device = connect(`role=device&cameraId=${camera.publicCameraId}`, {
        Authorization: `Bearer ${credential}`,
      });
      expect(await nextMessage(device)).toMatchObject({ type: 'device-ready' });
      return { camera, device };
    }
    const first = await cameraFixture('TURNCAMERA1');
    const second = await cameraFixture('TURNCAMERA2');
    const sessions = ['turn-owner-session-1', 'turn-owner-session-2'];
    for (const token of sessions)
      await store!.createSession({
        absoluteExpiresAt: new Date(Date.now() + 60_000),
        csrfHash: hashSecret('csrf'),
        idleExpiresAt: new Date(Date.now() + 60_000),
        tokenHash: hashSecret(token),
        userId: owner.id,
      });
    const guestToken = 'synthetic-guest-turn-budget';
    expect(
      await store!.createGuestLink({
        tokenHash: hashSecret(guestToken),
        householdId: owner.householdId,
        canListen: false,
        canTalk: false,
        canFlip: false,
        canPause: false,
        createdByUserId: owner.id,
        expiresAt: new Date(Date.now() + 60_000),
        publicCameraIds: [second.camera.publicCameraId],
      }),
    ).toBeTruthy();
    async function oneView(
      fixture: typeof first,
      headers: Record<string, string>,
    ) {
      const deviceReady = nextMessage(fixture.device);
      const viewer = connect(
        `role=viewer&cameraId=${fixture.camera.publicCameraId}`,
        headers,
      );
      const [onViewer, onDevice] = await Promise.all([
        nextMessage(viewer),
        deviceReady,
      ]);
      expect(onViewer).toMatchObject({ type: 'ready' });
      expect(onDevice).toMatchObject({ type: 'viewer-ready' });
      const gone = nextMessage(fixture.device);
      viewer.close();
      expect(await gone).toMatchObject({ type: 'peer-left' });
    }
    try {
      for (let index = 0; index < 24; index += 1)
        await oneView(first, {
          Authorization: `Bearer ${sessions[index % 2]}`,
        });
      const denied = connect(
        `role=viewer&cameraId=${first.camera.publicCameraId}`,
        { Authorization: `Bearer ${sessions[1]}` },
      );
      const deniedClosed = nextClose(denied);
      expect(await nextMessage(denied)).toEqual({
        type: 'error',
        code: 'turn_capacity',
      });
      expect(await deniedClosed).toBe(4008);
      for (let index = 0; index < 12; index += 1)
        await oneView(second, {
          Cookie: `beacon_guest_link=${guestToken}`,
          Origin: config!.WEB_ORIGIN,
        });
      const guestDenied = connect(
        `role=viewer&cameraId=${second.camera.publicCameraId}`,
        {
          Cookie: `beacon_guest_link=${guestToken}`,
          Origin: config!.WEB_ORIGIN,
        },
      );
      const guestClosed = nextClose(guestDenied);
      expect(await nextMessage(guestDenied)).toEqual({
        type: 'error',
        code: 'turn_capacity',
      });
      expect(await guestClosed).toBe(4008);
      expect(first.device.readyState).toBe(WebSocket.OPEN);
      expect(second.device.readyState).toBe(WebSocket.OPEN);
      await waitForCondition(async () => {
        const history = (await store!.listAccessHistory(owner.householdId))
          .events;
        return (
          history.filter(
            (event) =>
              event.eventType === 'live_view_rejected' &&
              event.metadata.reason === 'turn_capacity',
          ).length >= 2
        );
      }, 'both capacity rejections audited');
    } finally {
      first.device.close();
      second.device.close();
    }
  });
});
