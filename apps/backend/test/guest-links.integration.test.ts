import { randomUUID } from 'node:crypto';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import WebSocket from 'ws';

import { buildApp } from '../src/app.js';
import type { AppConfig } from '../src/config.js';
import { PostgresStore } from '../src/store.js';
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

function sessionCookies(headers: Record<string, unknown>): {
  cookie: string;
  csrf: string;
} {
  const values = headers['set-cookie'];
  const cookies = (Array.isArray(values) ? values : [values]).filter(
    (value): value is string => typeof value === 'string',
  );
  const pairs = cookies.map((value) => value.split(';')[0]!);
  const csrf = pairs
    .find((value) => value.startsWith('beacon_csrf='))
    ?.split('=')[1];
  if (!csrf) throw new Error('CSRF cookie missing');
  return { cookie: pairs.join('; '), csrf };
}

function guestCookie(headers: Record<string, unknown>): string {
  const values = headers['set-cookie'];
  const cookies = (Array.isArray(values) ? values : [values]).filter(
    (value): value is string => typeof value === 'string',
  );
  const pair = cookies.find((value) => value.startsWith('beacon_guest_link='));
  if (!pair) throw new Error('Guest link cookie missing');
  return pair.split(';')[0]!;
}

async function registerAndSignIn(
  email: string,
  remoteAddress: string,
): Promise<{ cookie: string; csrf: string; userId: string }> {
  const registration = await app!.inject({
    method: 'POST',
    payload: { email, password: 'a genuinely long password' },
    remoteAddress,
    url: '/api/auth/register',
  });
  const credentials = sessionCookies(registration.headers);
  return {
    ...credentials,
    userId: registration.json<{ user: { id: string } }>().user.id,
  };
}

async function pairCamera(
  memberCredentials: { cookie: string; csrf: string },
  deviceName: string,
): Promise<{ cameraId: string; credential: string; deviceId: string }> {
  const created = await app!.inject({
    headers: {
      cookie: memberCredentials.cookie,
      'x-csrf-token': memberCredentials.csrf,
    },
    method: 'POST',
    url: '/api/pairing-codes',
  });
  expect(created.statusCode).toBe(201);
  const code = created.json<{ code: string }>().code;
  const redeemed = await app!.inject({
    method: 'POST',
    payload: {
      installationId: randomUUID(),
      name: deviceName,
      pairingCode: code,
    },
    url: '/api/devices/register',
  });
  expect(redeemed.statusCode).toBe(201);
  const body = redeemed.json<{
    camera: { id: string };
    credential: string;
    device: { id: string };
  }>();
  return {
    cameraId: body.camera.id,
    credential: body.credential,
    deviceId: body.device.id,
  };
}

function connect(query: string, headers: Record<string, string>): WebSocket {
  return new WebSocket(`${baseUrl}/api/signaling?${query}`, { headers });
}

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

describe.skipIf(!app || !store)('anonymous guest links', () => {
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

  it('creates a link, redeems it for a cookie, and lists only the granted camera with the chosen permissions', async () => {
    const owner = await registerAndSignIn(
      'guest-link-owner@example.com',
      '10.1.0.1',
    );
    const granted = await pairCamera(owner, 'Front door');
    await pairCamera(owner, 'Backyard');

    const created = await app!.inject({
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrf },
      method: 'POST',
      payload: {
        cameraIds: [granted.cameraId],
        canListen: true,
        canFlip: false,
        canPause: false,
        canTalk: false,
        label: 'For grandma',
      },
      url: '/api/household/guest-links',
    });
    expect(created.statusCode).toBe(201);
    const { token } = created.json<{ token: string }>();

    const list = await app!.inject({
      headers: { cookie: owner.cookie },
      method: 'GET',
      url: '/api/household/guest-links',
    });
    expect(
      list.json<{
        guestLinks: { cameraIds: string[]; label: string | null }[];
      }>().guestLinks,
    ).toEqual([
      expect.objectContaining({
        cameraIds: [granted.cameraId],
        label: 'For grandma',
      }),
    ]);

    const entered = await app!.inject({
      method: 'POST',
      payload: { token },
      url: '/api/guest/enter',
    });
    expect(entered.statusCode).toBe(200);
    const cookie = guestCookie(entered.headers);

    const cameras = await app!.inject({
      headers: { cookie },
      method: 'GET',
      url: '/api/guest/cameras',
    });
    const list2 = cameras.json<{
      cameras: {
        canFlip: boolean;
        canListen: boolean;
        canPause: boolean;
        canTalk: boolean;
        id: string;
      }[];
    }>().cameras;
    expect(list2).toEqual([
      expect.objectContaining({
        canFlip: false,
        canListen: true,
        canPause: false,
        canTalk: false,
        id: granted.cameraId,
      }),
    ]);
  });

  it('lets a shared link be opened many times, and never keeps its cookie past the link (F10, V51)', async () => {
    const owner = await registerAndSignIn(
      'guest-link-cookie-owner@example.com',
      '10.1.0.9',
    );
    const camera = await pairCamera(owner, 'Playroom');
    const created = await app!.inject({
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrf },
      method: 'POST',
      payload: {
        cameraIds: [camera.cameraId],
        canFlip: false,
        canListen: true,
        canPause: false,
        canTalk: false,
        expiresInHours: 1,
      },
      url: '/api/household/guest-links',
    });
    expect(created.statusCode).toBe(201);
    const { token } = created.json<{ token: string }>();
    // A family on one network, a TV that reloads: well past the old ten per hour.
    for (let index = 0; index < 25; index += 1) {
      const entered = await app!.inject({
        method: 'POST',
        payload: { token },
        remoteAddress: '10.1.9.9',
        url: '/api/guest/enter',
      });
      expect(entered.statusCode, 'entry ' + index).toBe(200);
      if (index === 0) {
        const raw = entered.headers['set-cookie'];
        const header = (Array.isArray(raw) ? raw : [raw]).find((value) =>
          String(value).startsWith('beacon_guest_link='),
        );
        const maxAge = Number(/Max-Age=(\d+)/u.exec(String(header))?.[1]);
        // The link lasts one hour; the cookie must not last thirty days.
        expect(maxAge).toBeGreaterThan(0);
        expect(maxAge).toBeLessThanOrEqual(3_600);
      }
    }
  });

  it('rejects an invalid or already-revoked link token', async () => {
    const owner = await registerAndSignIn(
      'guest-link-bad-owner@example.com',
      '10.1.1.1',
    );
    const camera = await pairCamera(owner, 'Garage');

    const badToken = await app!.inject({
      method: 'POST',
      payload: { token: 'x'.repeat(40) },
      url: '/api/guest/enter',
    });
    expect(badToken.statusCode).toBe(404);

    const created = await app!.inject({
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrf },
      method: 'POST',
      payload: { cameraIds: [camera.cameraId], canListen: false },
      url: '/api/household/guest-links',
    });
    const { id, token } = created.json<{ id: string; token: string }>();

    const revoked = await app!.inject({
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrf },
      method: 'DELETE',
      url: `/api/household/guest-links/${id}`,
    });
    expect(revoked.statusCode).toBe(204);

    const enteredAfterRevoke = await app!.inject({
      method: 'POST',
      payload: { token },
      url: '/api/guest/enter',
    });
    expect(enteredAfterRevoke.statusCode).toBe(404);
  });

  it('ends only the active temporary peer at expiry and rejects replay', async () => {
    const owner = await registerAndSignIn('deadline@example.com', '10.1.3.1');
    const camera = await pairCamera(owner, 'Synthetic');
    const created = await app!.inject({
      headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrf },
      method: 'POST',
      payload: {
        cameraIds: [camera.cameraId],
        canListen: true,
        canTalk: true,
        expiresInHours: 1,
      },
      url: '/api/household/guest-links',
    });
    expect(created.statusCode).toBe(201);
    const { token, expiresAt } = created.json<{
      token: string;
      expiresAt: string;
    }>();
    const enter = () =>
      app!.inject({
        method: 'POST',
        payload: { token },
        url: '/api/guest/enter',
      });
    const cookie = guestCookie((await enter()).headers);
    const query = 'role=viewer&cameraId=' + camera.cameraId;
    const headers = { Cookie: cookie, Origin: config!.WEB_ORIGIN };
    const device = connect('role=device&cameraId=' + camera.cameraId, {
      Authorization: 'Bearer ' + camera.credential,
    });
    const sockets = [device];
    try {
      await nextMessage(device);
      const join = async (credentials: typeof headers) => {
        const admission = nextMessage(device);
        const viewer = connect(query, credentials);
        sockets.push(viewer);
        const [ready, notice] = await Promise.all([
          nextMessage(viewer),
          admission,
        ]);
        expect(ready.type).toBe('ready');
        expect(notice).toMatchObject({
          type: 'viewer-ready',
          connectionId: ready.connectionId,
        });
        expect(JSON.stringify([notice, ready]).includes(token)).toBe(false);
        expect(ready).not.toHaveProperty('guestRemainingMs');
        return { viewer, connectionId: ready.connectionId, notice };
      };
      const independent = await join({ ...headers, Cookie: owner.cookie });
      expect(independent.notice).not.toHaveProperty('guestRemainingMs');
      // Advance only the grant clock and deadline, leaving socket I/O and polling real.
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      vi.setSystemTime(Date.parse(expiresAt) - 1000);
      const cancelled = await join(headers);
      const left = nextMessage(device);
      cancelled.viewer.close();
      expect(await left).toMatchObject({
        type: 'peer-left',
        connectionId: cancelled.connectionId,
      });
      const { viewer, connectionId, notice } = await join(headers);
      expect(notice).toHaveProperty('guestRemainingMs', 1000);
      const connected = nextMessage(viewer);
      device.send(JSON.stringify({ type: 'connected', connectionId }));
      expect(await connected).toMatchObject({
        type: 'connected',
        connectionId,
      });
      const events: Record<string, unknown>[] = [];
      device.on('message', (data) => {
        if (!Buffer.isBuffer(data))
          throw new Error('Expected a signaling buffer');
        events.push(
          JSON.parse(data.toString('utf8')) as Record<string, unknown>,
        );
      });
      const talk = nextMessage(device);
      viewer.send(JSON.stringify({ type: 'talk-request', connectionId }));
      expect(await talk).toMatchObject({
        type: 'talk-state',
        active: true,
        connectionId,
      });
      vi.advanceTimersByTime(999);
      expect(viewer.readyState).toBe(WebSocket.OPEN);
      const closed = nextClose(viewer);
      vi.advanceTimersByTime(1);
      await vi.waitFor(() =>
        expect(events).toContainEqual({
          type: 'peer-left',
          connectionId,
          code: 'authorization_lost',
        }),
      );
      expect(await closed).toBe(4003);
      expect(events).toContainEqual({
        type: 'talk-state',
        active: false,
        connectionId,
      });
      const stale = nextMessage(device);
      device.send(
        JSON.stringify({ type: 'offer', sdp: 'synthetic', connectionId }),
      );
      expect(await stale).toMatchObject({
        type: 'error',
        code: 'invalid_connection',
      });
      const stillLive = nextMessage(device);
      independent.viewer.send(
        JSON.stringify({
          type: 'talk-request',
          connectionId: independent.connectionId,
        }),
      );
      expect(await stillLive).toMatchObject({
        type: 'talk-state',
        active: true,
        connectionId: independent.connectionId,
      });
      expect((await enter()).statusCode).toBe(404);
      expect(
        (
          await app!.inject({
            headers: { cookie },
            method: 'GET',
            url: '/api/guest/cameras',
          })
        ).statusCode,
      ).toBe(401);
      const replay = connect(query, headers);
      sockets.push(replay);
      replay.on('message', () => events.push({ type: 'unexpected replay' }));
      expect(await nextClose(replay)).toBe(4003);
      expect(events.map((event) => event.type)).toEqual([
        'talk-state',
        'talk-state',
        'peer-left',
        'error',
        'talk-state',
      ]);
    } finally {
      vi.useRealTimers();
      for (const socket of sockets) socket.close();
    }
  });

  it('immediately revokes only the intended guest link, releases talk, and rejects replay', async () => {
    const owner = await registerAndSignIn(
      'guest-link-ws-owner@example.com',
      '10.1.2.1',
    );
    const outsider = await registerAndSignIn(
      'guest-link-ws-outsider@example.com',
      '10.1.2.2',
    );
    const granted = await pairCamera(owner, 'Front porch');
    const notGranted = await pairCamera(owner, 'Side gate');
    const ownerHeaders = { cookie: owner.cookie, 'x-csrf-token': owner.csrf };
    const create = async () => {
      const created = await app!.inject({
        headers: ownerHeaders,
        method: 'POST',
        payload: {
          cameraIds: [granted.cameraId],
          canListen: true,
          canTalk: true,
        },
        url: '/api/household/guest-links',
      });
      expect(created.statusCode).toBe(201);
      const { token, id } = created.json<{ token: string; id: string }>();
      const entered = await app!.inject({
        method: 'POST',
        payload: { token },
        url: '/api/guest/enter',
      });
      return { token, id, cookie: guestCookie(entered.headers) };
    };
    const grant = await create();
    const otherGrant = await create();
    const headers = { Cookie: grant.cookie, Origin: config!.WEB_ORIGIN };
    const deniedCamera = connect(
      `role=viewer&cameraId=${notGranted.cameraId}`,
      headers,
    );
    expect(await nextClose(deniedCamera)).toBe(4003);
    const device = connect(`role=device&cameraId=${granted.cameraId}`, {
      Authorization: `Bearer ${granted.credential}`,
    });
    const sockets = [device];
    try {
      await nextMessage(device);
      const join = async (cookie: string) => {
        const admission = nextMessage(device);
        const viewer = connect(`role=viewer&cameraId=${granted.cameraId}`, {
          ...headers,
          Cookie: cookie,
        });
        sockets.push(viewer);
        const [ready, notice] = await Promise.all([
          nextMessage(viewer),
          admission,
        ]);
        expect(ready.type).toBe('ready');
        expect(notice).toMatchObject({
          type: 'viewer-ready',
          connectionId: ready.connectionId,
        });
        expect(notice).not.toHaveProperty('guestLinkId');
        expect(ready).not.toHaveProperty('guestLinkId');
        return { viewer, connectionId: ready.connectionId };
      };
      const first = await join(grant.cookie);
      const second = await join(otherGrant.cookie);
      const independent = await join(owner.cookie);
      const connected = nextMessage(first.viewer);
      device.send(
        JSON.stringify({ type: 'connected', connectionId: first.connectionId }),
      );
      await connected;
      const talk = nextMessage(device);
      first.viewer.send(
        JSON.stringify({
          type: 'talk-request',
          connectionId: first.connectionId,
        }),
      );
      expect(await talk).toMatchObject({
        type: 'talk-state',
        active: true,
        connectionId: first.connectionId,
      });
      const revoke = (credentials: typeof ownerHeaders) =>
        app!.inject({
          headers: credentials,
          method: 'DELETE',
          url: `/api/household/guest-links/${grant.id.toUpperCase()}`,
        });
      expect(
        (
          await revoke({
            cookie: outsider.cookie,
            'x-csrf-token': outsider.csrf,
          })
        ).statusCode,
      ).toBe(404);
      expect(first.viewer.readyState).toBe(WebSocket.OPEN);
      const events: Record<string, unknown>[] = [];
      device.on('message', (data) => {
        if (Buffer.isBuffer(data))
          events.push(
            JSON.parse(data.toString('utf8')) as Record<string, unknown>,
          );
      });
      const closed = nextClose(first.viewer);
      expect((await revoke(ownerHeaders)).statusCode).toBe(204);
      // nextClose has a 2-second timeout, much shorter than the 15-second monitor.
      expect(await closed).toBe(4003);
      await vi.waitFor(() =>
        expect(events).toContainEqual({
          type: 'peer-left',
          code: 'authorization_lost',
          connectionId: first.connectionId,
        }),
      );
      expect(events).toContainEqual({
        type: 'talk-state',
        active: false,
        connectionId: first.connectionId,
      });
      expect(second.viewer.readyState).toBe(WebSocket.OPEN);
      expect(independent.viewer.readyState).toBe(WebSocket.OPEN);
      const nextTalk = nextMessage(device);
      second.viewer.send(
        JSON.stringify({
          type: 'talk-request',
          connectionId: second.connectionId,
        }),
      );
      expect(await nextTalk).toMatchObject({
        type: 'talk-state',
        active: true,
        connectionId: second.connectionId,
      });
      const replay = connect(
        `role=viewer&cameraId=${granted.cameraId}`,
        headers,
      );
      sockets.push(replay);
      expect(await nextClose(replay)).toBe(4003);
      expect(
        (
          await app!.inject({
            method: 'POST',
            url: '/api/guest/enter',
            payload: { token: otherGrant.token },
          })
        ).statusCode,
      ).toBe(200);
    } finally {
      for (const socket of sockets) socket.close();
    }
  });

  it('rejects a stale guest authorization snapshot that races durable revocation', async () => {
    const owner = await registerAndSignIn(
      'guest-admission-race@example.com',
      '10.1.3.1',
    );
    const camera = await pairCamera(owner, 'Race fixture');
    const ownerHeaders = { cookie: owner.cookie, 'x-csrf-token': owner.csrf };
    const grant = await app!.inject({
      headers: ownerHeaders,
      method: 'POST',
      payload: { cameraIds: [camera.cameraId] },
      url: '/api/household/guest-links',
    });
    expect(grant.statusCode).toBe(201);
    const { token, id } = grant.json<{ token: string; id: string }>();
    const entered = await app!.inject({
      method: 'POST',
      payload: { token },
      url: '/api/guest/enter',
    });
    const cookie = guestCookie(entered.headers);
    const device = connect(`role=device&cameraId=${camera.cameraId}`, {
      Authorization: `Bearer ${camera.credential}`,
    });
    const sockets = [device];
    const original = store!.findGuestAccessibleCamera.bind(store!);
    let capture!: () => void;
    let release!: () => void;
    const captured = new Promise<void>((resolve) => {
      capture = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const spy = vi
      .spyOn(store!, 'findGuestAccessibleCamera')
      .mockImplementationOnce(async (...args) => {
        const snapshot = await original(...args);
        capture();
        await released;
        return snapshot;
      });
    try {
      await nextMessage(device);
      const messages: string[] = [];
      device.on('message', (data) => {
        if (Buffer.isBuffer(data)) messages.push(data.toString('utf8'));
      });
      const viewer = connect(`role=viewer&cameraId=${camera.cameraId}`, {
        Cookie: cookie,
        Origin: config!.WEB_ORIGIN,
      });
      sockets.push(viewer);
      const closed = nextClose(viewer);
      await captured;
      expect(
        (
          await app!.inject({
            method: 'DELETE',
            url: `/api/household/guest-links/${id}`,
            headers: ownerHeaders,
          })
        ).statusCode,
      ).toBe(204);
      release();
      expect(await closed).toBe(4003);
      expect(spy).toHaveBeenCalledTimes(2);
      expect(messages.some((message) => message.includes('viewer-ready'))).toBe(
        false,
      );
    } finally {
      release();
      spy.mockRestore();
      for (const socket of sockets) socket.close();
    }
  });
});
