import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';

import { buildApp } from '../src/app.js';
import type { AppConfig } from '../src/config.js';
import { PostgresStore } from '../src/store.js';
import { resetTestDatabase, testDatabaseUrl } from './test-database.js';

const databaseUrl = testDatabaseUrl();
const store = databaseUrl
  ? new PostgresStore(databaseUrl, {
      encryptionKey: randomBytes(32).toString('base64url'),
      fingerprintKey: randomBytes(32).toString('base64url'),
    })
  : null;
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

async function inviteAndAccept(
  ownerCredentials: { cookie: string; csrf: string },
  role: 'admin' | 'viewer' | 'guest',
  email: string,
  remoteAddress: string,
  defaults?: {
    defaultCanListen?: boolean;
    defaultCanTalk?: boolean;
    defaultCanFlip?: boolean;
    defaultCanPause?: boolean;
  },
): Promise<{ cookie: string; csrf: string; userId: string }> {
  const invite = await app!.inject({
    headers: {
      cookie: ownerCredentials.cookie,
      'x-csrf-token': ownerCredentials.csrf,
    },
    method: 'POST',
    payload: {
      email,
      role,
      ...(role === 'guest' ? { expiresInHours: 24 } : {}),
      ...(role === 'viewer' ? { cameraAccess: 'all' } : {}),
      ...defaults,
    },
    url: '/api/household/invitations',
  });
  const token = invite.json<{ token: string }>().token;
  const member = await registerAndSignIn(email, remoteAddress);
  const accept = await app!.inject({
    headers: {
      cookie: member.cookie,
      'x-csrf-token': member.csrf,
    },
    method: 'POST',
    payload: { token },
    url: '/api/household/invitations/accept',
  });
  expect(accept.statusCode).toBe(200);
  const { householdId } = accept.json<{ householdId: string }>();
  // Matches the real client flow (HouseholdSharingSettings' acceptInvitation):
  // accepting alone only creates the membership, it doesn't switch this
  // session's active household to it.
  const switched = await app!.inject({
    headers: {
      cookie: member.cookie,
      'x-csrf-token': member.csrf,
    },
    method: 'PUT',
    payload: { householdId },
    url: '/api/account/household',
  });
  expect(switched.statusCode).toBe(204);
  return member;
}

async function pairCamera(
  memberCredentials: { cookie: string; csrf: string },
  deviceName: string,
): Promise<{ cameraId: string; deviceId: string }> {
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
    device: { id: string };
  }>();
  return { cameraId: body.camera.id, deviceId: body.device.id };
}

describe.skipIf(!app || !store)(
  'camera pairing and removal permissions',
  () => {
    beforeAll(async () => {
      await app!.listen({ host: '127.0.0.1', port: 0 });
    });
    beforeEach(async () => {
      await resetTestDatabase(store!.pool);
    });

    afterAll(async () => {
      await app?.close();
    });

    it('requires separate local confirmation and issues only a browser cookie', async () => {
      const owner = await registerAndSignIn('reverse@example.com', '127.0.0.2');
      const post = (
        payload: Record<string, unknown>,
        headers: Record<string, string> = {},
      ) =>
        app!.inject({
          method: 'POST',
          url: '/api/browser-devices/claims',
          headers: { origin: config!.WEB_ORIGIN, ...headers },
          payload,
        });
      const installationId = randomUUID();
      const start = { action: 'create', installationId };
      expect(
        (await post(start, { origin: 'https://invalid.example' })).statusCode,
      ).toBe(403);
      const created = await post(start);
      expect(created.statusCode).toBe(201);
      const { id, code, proof } = created.json<{
        id: string;
        code: string;
        proof: string;
      }>();
      const local = { id, installationId, proof };
      const request = { action: 'request', code, name: 'Test camera' };
      expect((await post(request, { cookie: owner.cookie })).statusCode).toBe(
        403,
      );
      const headers = { cookie: owner.cookie, 'x-csrf-token': owner.csrf };
      const requested = await post(request, headers);
      expect(requested.json()).toEqual({ id });
      expect(requested.headers['set-cookie']).toBeUndefined();
      const status = await post({ ...local, action: 'status' });
      const account = await post({ action: 'account-status', id }, headers);
      expect(status.json()).toEqual(account.json());
      const approve = {
        ...local,
        action: 'approve',
        match: status.json<{ match: string }>().match,
      };
      expect(
        (
          await post({
            ...approve,
            proof: randomBytes(32).toString('base64url'),
          })
        ).statusCode,
      ).toBe(404);
      const paired = await post(approve);
      expect(paired.statusCode).toBe(200);
      expect(Object.keys(paired.json()).sort()).toEqual([
        'cameraId',
        'deviceId',
      ]);
      expect(
        paired.cookies.some(
          (c) =>
            c.name === 'beacon_browser_camera' &&
            c.httpOnly &&
            c.sameSite === 'Strict',
        ),
      ).toBe(true);
      expect((await post(approve)).json()).toEqual(paired.json());
      const restored = await app!.inject({
        method: 'POST',
        url: '/api/browser-devices/restore',
        headers: {
          origin: config!.WEB_ORIGIN,
          cookie: paired.cookies.map((c) => c.name + '=' + c.value).join('; '),
        },
        payload: {
          installationId,
          name: 'Test camera',
          sources: [
            {
              sourceKey: 'browser:synthetic',
              name: 'Synthetic',
              facing: 'external',
            },
          ],
        },
      });
      expect(restored.statusCode).toBe(200);
      expect(restored.json<{ cameras: unknown[] }>().cameras).toMatchObject([
        {
          id: paired.json<{ cameraId: string }>().cameraId,
          sourceKey: 'browser:synthetic',
        },
      ]);
      expect((await post(approve)).json()).toEqual(paired.json());
    });

    it('rejects a foreign browser ID and allows a fresh registration without transferring ownership', async () => {
      const owner = await registerAndSignIn(
        'camera-one@example.com',
        '10.0.9.1',
      );
      const other = await registerAndSignIn(
        'camera-two@example.com',
        '10.0.9.2',
      );
      const register = (user: typeof owner, installationId: string) =>
        app!.inject({
          method: 'POST',
          headers: { cookie: user.cookie, 'x-csrf-token': user.csrf },
          payload: {
            installationId,
            name: 'Synthetic browser',
            sources: [
              { facing: 'external', name: 'Test', sourceKey: 'browser:fake' },
            ],
          },
          url: '/api/browser-devices',
        });
      const id = randomUUID();
      const first = await register(owner, id);
      expect(first.statusCode).toBe(201);
      const resume = (user: typeof owner) =>
        app!.inject({
          method: 'POST',
          url: '/api/browser-devices/resume',
          headers: { cookie: user.cookie, 'x-csrf-token': user.csrf },
          payload: {
            cameraId: first.json<{ cameras: { id: string }[] }>().cameras[0]!
              .id,
          },
        });
      expect((await resume(owner)).statusCode).toBe(200);
      expect((await resume(other)).statusCode).toBe(401);
      const denied = await register(other, id);
      expect(denied.statusCode).toBe(409);
      expect(denied.json()).toEqual({
        code: 'browser_installation_conflict',
        error: 'This browser registration cannot be reused.',
      });
      const fresh = await register(other, randomUUID());
      expect(fresh.statusCode).toBe(201);
      type Registration = { device: { id: string } };
      expect(fresh.json<Registration>().device.id).not.toBe(
        first.json<Registration>().device.id,
      );
      expect((await register(owner, id)).json<Registration>().device.id).toBe(
        first.json<Registration>().device.id,
      );
    });

    it('lets a viewer cancel only their own unused code', async () => {
      const owner = await registerAndSignIn(
        'cancel-owner@example.com',
        '10.0.1.1',
      );
      const viewer = await inviteAndAccept(
        owner,
        'viewer',
        'cancel-viewer@example.com',
        '10.0.1.2',
      );
      const headers = (member: { cookie: string; csrf: string }) => ({
        cookie: member.cookie,
        'x-csrf-token': member.csrf,
      });
      async function issue(member: typeof viewer | typeof owner) {
        const response = await app!.inject({
          headers: headers(member),
          method: 'POST',
          url: '/api/pairing-codes',
        });
        expect(response.statusCode).toBe(201);
        return response.json<{ id: string; code: string }>();
      }
      const own = await issue(viewer);
      const foreign = await issue(owner);
      const cancel = (id: string, member: typeof viewer | typeof owner) =>
        app!.inject({
          headers: headers(member),
          method: 'DELETE',
          url: '/api/pairing-codes/' + id,
        });
      expect((await cancel(foreign.id, viewer)).statusCode).toBe(404);
      expect((await cancel(own.id, viewer)).statusCode).toBe(204);
      expect((await cancel(own.id, viewer)).statusCode).toBe(404);
      expect((await cancel(foreign.id, owner)).statusCode).toBe(204);
    });

    it('lets a viewer pair a camera, see it immediately, and remove only it', async () => {
      const owner = await registerAndSignIn(
        'pair-owner@example.com',
        '10.0.1.1',
      );
      const viewer = await inviteAndAccept(
        owner,
        'viewer',
        'pair-viewer@example.com',
        '10.0.1.2',
      );

      const paired = await pairCamera(viewer, 'Viewer phone');

      const cameraList = await app!.inject({
        headers: { cookie: viewer.cookie },
        method: 'GET',
        url: '/api/cameras',
      });
      const cameras = cameraList.json<{
        cameras: { canRemove: boolean; canLeave: boolean; id: string }[];
      }>().cameras;
      expect(cameras).toEqual([
        expect.objectContaining({
          canLeave: true,
          canRemove: true,
          id: paired.cameraId,
        }),
      ]);

      const otherViewer = await inviteAndAccept(
        owner,
        'viewer',
        'pair-other-viewer@example.com',
        '10.0.1.3',
      );
      const deniedRemoval = await app!.inject({
        headers: {
          cookie: otherViewer.cookie,
          'x-csrf-token': otherViewer.csrf,
        },
        method: 'DELETE',
        url: `/api/devices/${paired.deviceId}`,
      });
      expect(deniedRemoval.statusCode).toBe(403);

      const selfRemoval = await app!.inject({
        headers: { cookie: viewer.cookie, 'x-csrf-token': viewer.csrf },
        method: 'DELETE',
        url: `/api/devices/${paired.deviceId}`,
      });
      expect(selfRemoval.statusCode).toBe(204);
    });

    it('lets the owner remove any camera regardless of who paired it', async () => {
      const owner = await registerAndSignIn(
        'owner-removes@example.com',
        '10.0.2.1',
      );
      const viewer = await inviteAndAccept(
        owner,
        'viewer',
        'owner-removes-viewer@example.com',
        '10.0.2.2',
      );
      const paired = await pairCamera(viewer, "Viewer's camera");

      const removed = await app!.inject({
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrf },
        method: 'DELETE',
        url: `/api/devices/${paired.deviceId}`,
      });
      expect(removed.statusCode).toBe(204);
    });

    it('blocks a guest from pairing a camera', async () => {
      const owner = await registerAndSignIn(
        'guest-owner@example.com',
        '10.0.3.1',
      );
      const guest = await inviteAndAccept(
        owner,
        'guest',
        'guest-pairer@example.com',
        '10.0.3.2',
      );
      const attempt = await app!.inject({
        headers: { cookie: guest.cookie, 'x-csrf-token': guest.csrf },
        method: 'POST',
        url: '/api/pairing-codes',
      });
      expect(attempt.statusCode).toBe(403);
    });

    it('pairs an unsigned browser with an owner code, restores it, and rejects a revoked credential', async () => {
      const owner = await registerAndSignIn(
        'browser-pair-owner@example.com',
        '10.0.6.1',
      );
      const created = await app!.inject({
        method: 'POST',
        url: '/api/pairing-codes',
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrf },
      });
      expect(created.statusCode).toBe(201);
      const code = created.json<{ code: string }>().code;
      const installationId = randomUUID();
      const payload = {
        installationId,
        name: 'Spare browser',
        pairingCode: code,
        sources: [
          { sourceKey: 'browser:webcam', name: 'Webcam', facing: 'external' },
        ],
      };
      const wrongOrigin = await app!.inject({
        method: 'POST',
        url: '/api/browser-devices/pair',
        headers: { origin: 'https://untrusted.example' },
        payload,
      });
      expect(wrongOrigin.statusCode).toBe(403);
      const paired = await app!.inject({
        method: 'POST',
        url: '/api/browser-devices/pair',
        headers: { origin: config!.WEB_ORIGIN },
        payload,
      });
      expect(paired.statusCode).toBe(201);
      const body = paired.json<{
        cameras: Array<{ id: string }>;
        device: { id: string };
      }>();
      expect(body.cameras).toHaveLength(1);
      const cookieHeader = paired.headers['set-cookie'];
      const cookie = (
        Array.isArray(cookieHeader) ? cookieHeader : [cookieHeader]
      ).find(
        (value) =>
          typeof value === 'string' &&
          value.startsWith('beacon_browser_camera='),
      );
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('SameSite=Strict');
      const cookiePair = cookie!.split(';')[0]!;
      const resume = (id = installationId) =>
        app!.inject({
          method: 'POST',
          url: '/api/browser-devices/restore',
          headers: { origin: config!.WEB_ORIGIN, cookie: cookiePair },
          payload: { installationId: id, cameraId: body.cameras[0]!.id },
        });
      expect((await resume()).statusCode).toBe(200);
      expect((await resume(randomUUID())).statusCode).toBe(401);
      for (const enabled of [true, false]) {
        // The remote privacy UI only toggles Android devices. Exercise the
        // stored privacy gate directly on this disposable browser fixture.
        await store!.pool.query(
          'UPDATE cameras SET privacy_mode=$1 WHERE public_device_id=$2',
          [enabled, body.device.id],
        );
        expect((await resume()).statusCode).toBe(enabled ? 401 : 200);
      }
      const restored = await app!.inject({
        method: 'POST',
        url: '/api/browser-devices/restore',
        headers: { origin: config!.WEB_ORIGIN, cookie: cookiePair },
        payload: {
          installationId,
          name: 'Spare browser',
          sources: payload.sources,
        },
      });
      expect(restored.statusCode).toBe(200);
      expect(
        restored.json<{ cameras: Array<{ id: string }> }>().cameras[0]?.id,
      ).toBe(body.cameras[0]?.id);
      const reused = await app!.inject({
        method: 'POST',
        url: '/api/browser-devices/pair',
        headers: { origin: config!.WEB_ORIGIN },
        payload: { ...payload, installationId: randomUUID() },
      });
      expect(reused.statusCode).toBe(400);
      const address = app!.server.address();
      if (!address || typeof address === 'string')
        throw new Error('Expected TCP address');
      const socket = new WebSocket(
        `ws://127.0.0.1:${address.port}/api/signaling?role=producer&cameraId=${body.cameras[0]!.id}`,
        { headers: { origin: config!.WEB_ORIGIN, cookie: cookiePair } },
      );
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('Producer connection timeout')),
          2_000,
        );
        socket.once('message', (raw) => {
          clearTimeout(timer);
          try {
            if (!Buffer.isBuffer(raw))
              throw new Error('Expected producer message buffer');
            expect(JSON.parse(raw.toString('utf8'))).toMatchObject({
              type: 'device-ready',
            });
            resolve();
          } catch (error) {
            reject(
              error instanceof Error
                ? error
                : new Error('Invalid producer response'),
            );
          }
        });
        socket.once('error', reject);
      });
      socket.close();
      const deleted = await app!.inject({
        method: 'DELETE',
        url: `/api/devices/${body.device.id}`,
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrf },
      });
      expect(deleted.statusCode).toBe(204);
      expect((await resume()).statusCode).toBe(401);
      const revoked = await app!.inject({
        method: 'POST',
        url: '/api/browser-devices/restore',
        headers: { origin: config!.WEB_ORIGIN, cookie: cookiePair },
        payload: {
          installationId,
          name: 'Spare browser',
          sources: payload.sources,
        },
      });
      expect(revoked.statusCode).toBe(401);
    });

    it('lets a viewer leave a camera an admin shared with them, without unpairing it', async () => {
      const owner = await registerAndSignIn(
        'leave-owner@example.com',
        '10.0.4.1',
      );
      const paired = await pairCamera(owner, "Owner's camera");
      const viewer = await inviteAndAccept(
        owner,
        'viewer',
        'leave-viewer@example.com',
        '10.0.4.2',
      );

      const membersBefore = await app!.inject({
        headers: { cookie: owner.cookie },
        method: 'GET',
        url: '/api/household/sharing',
      });
      const memberId = membersBefore
        .json<{
          members: { id: string; userId: string }[];
        }>()
        .members.find((member) => member.userId === viewer.userId)!.id;
      await app!.inject({
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrf },
        method: 'PUT',
        payload: {
          grants: [
            {
              cameraId: paired.cameraId,
              canFlip: false,
              canListen: false,
              canPause: false,
              canTalk: false,
            },
          ],
        },
        url: `/api/household/members/${memberId}/grants`,
      });

      const leave = await app!.inject({
        headers: { cookie: viewer.cookie, 'x-csrf-token': viewer.csrf },
        method: 'DELETE',
        url: `/api/account/cameras/${paired.cameraId}`,
      });
      expect(leave.statusCode).toBe(204);

      const viewerCameras = await app!.inject({
        headers: { cookie: viewer.cookie },
        method: 'GET',
        url: '/api/cameras',
      });
      expect(viewerCameras.json<{ cameras: unknown[] }>().cameras).toHaveLength(
        0,
      );

      const ownerCameras = await app!.inject({
        headers: { cookie: owner.cookie },
        method: 'GET',
        url: '/api/cameras',
      });
      expect(ownerCameras.json<{ cameras: unknown[] }>().cameras).toHaveLength(
        1,
      );
    });

    it('applies the permissions chosen at invite time to the viewer default grant', async () => {
      const owner = await registerAndSignIn(
        'defaults-owner@example.com',
        '10.0.5.1',
      );
      await pairCamera(owner, 'Front porch');
      const viewer = await inviteAndAccept(
        owner,
        'viewer',
        'defaults-viewer@example.com',
        '10.0.5.2',
        { defaultCanFlip: true, defaultCanListen: true, defaultCanTalk: false },
      );

      const cameraList = await app!.inject({
        headers: { cookie: viewer.cookie },
        method: 'GET',
        url: '/api/cameras',
      });
      const [camera] = cameraList.json<{
        cameras: {
          canFlip: boolean;
          canListen: boolean;
          canPause: boolean;
          canTalk: boolean;
        }[];
      }>().cameras;
      expect(camera).toMatchObject({
        canFlip: true,
        canListen: true,
        canPause: false,
        canTalk: false,
      });
    });

    it('blocks flip and pause for a viewer without those specific grants, even with view access', async () => {
      const owner = await registerAndSignIn(
        'grant-scope-owner@example.com',
        '10.0.6.1',
      );
      const paired = await pairCamera(owner, 'Backyard');
      // View-only: no listen/talk/flip/pause.
      const viewer = await inviteAndAccept(
        owner,
        'viewer',
        'grant-scope-viewer@example.com',
        '10.0.6.2',
      );

      const flip = await app!.inject({
        headers: { cookie: viewer.cookie, 'x-csrf-token': viewer.csrf },
        method: 'POST',
        url: `/api/cameras/${paired.cameraId}/activate`,
      });
      expect(flip.statusCode).toBe(403);

      const membersBefore = await app!.inject({
        headers: { cookie: owner.cookie },
        method: 'GET',
        url: '/api/household/sharing',
      });
      const memberId = membersBefore
        .json<{ members: { id: string; userId: string }[] }>()
        .members.find((member) => member.userId === viewer.userId)!.id;
      await app!.inject({
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrf },
        method: 'PUT',
        payload: {
          grants: [
            {
              cameraId: paired.cameraId,
              canFlip: true,
              canListen: false,
              canPause: false,
              canTalk: false,
            },
          ],
        },
        url: `/api/household/members/${memberId}/grants`,
      });

      // Now granted canFlip: gets past the permission check. The device
      // isn't actually connected in this test, so the switch itself still
      // fails, but with 409 (offline), not 403 (forbidden) -- proof the
      // authorization check passed this time.
      const retried = await app!.inject({
        headers: { cookie: viewer.cookie, 'x-csrf-token': viewer.csrf },
        method: 'POST',
        url: `/api/cameras/${paired.cameraId}/activate`,
      });
      expect(retried.statusCode).toBe(409);
    });

    it('blocks privacy/pause for a viewer without canPause on that device', async () => {
      const owner = await registerAndSignIn(
        'pause-owner@example.com',
        '10.0.7.1',
      );
      const paired = await pairCamera(owner, 'Nursery');
      const viewer = await inviteAndAccept(
        owner,
        'viewer',
        'pause-viewer@example.com',
        '10.0.7.2',
        { defaultCanListen: true },
      );

      const pause = await app!.inject({
        headers: { cookie: viewer.cookie, 'x-csrf-token': viewer.csrf },
        method: 'PUT',
        payload: { enabled: true },
        url: `/api/devices/${paired.deviceId}/privacy`,
      });
      expect(pause.statusCode).toBe(403);
    });

    it('only permanently removes a member after they have been revoked', async () => {
      const owner = await registerAndSignIn(
        'remove-owner@example.com',
        '10.0.8.1',
      );
      const viewer = await inviteAndAccept(
        owner,
        'viewer',
        'remove-viewer@example.com',
        '10.0.8.2',
      );
      const members = await app!.inject({
        headers: { cookie: owner.cookie },
        method: 'GET',
        url: '/api/household/sharing',
      });
      const memberId = members
        .json<{ members: { id: string; userId: string }[] }>()
        .members.find((member) => member.userId === viewer.userId)!.id;

      const tooEarly = await app!.inject({
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrf },
        method: 'DELETE',
        url: `/api/household/members/${memberId}/permanently`,
      });
      expect(tooEarly.statusCode).toBe(409);

      const revoked = await app!.inject({
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrf },
        method: 'DELETE',
        url: `/api/household/members/${memberId}`,
      });
      expect(revoked.statusCode).toBe(204);

      const removed = await app!.inject({
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrf },
        method: 'DELETE',
        url: `/api/household/members/${memberId}/permanently`,
      });
      expect(removed.statusCode).toBe(204);

      const after = await app!.inject({
        headers: { cookie: owner.cookie },
        method: 'GET',
        url: '/api/household/sharing',
      });
      expect(
        after
          .json<{ members: { id: string }[] }>()
          .members.some((member) => member.id === memberId),
      ).toBe(false);
    });
  },
);
