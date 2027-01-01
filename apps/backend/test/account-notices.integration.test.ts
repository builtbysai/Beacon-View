import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { createTell } from '../src/account-notices.js';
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
      RESEND_API_KEY: 'test-resend-key',
      RESEND_FROM: 'Beacon <noreply@example.com>',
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

function stubResend(): { calls: string[] } {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((_url: unknown, init?: RequestInit) => {
      calls.push(typeof init?.body === 'string' ? init.body : '');
      return Promise.resolve(new Response(null, { status: 200 }));
    }),
  );
  return { calls };
}

function tokenFromEmail(body: string): string {
  const text = (JSON.parse(body) as { text: string }).text;
  const match = /token=([^\s&]+)/u.exec(text);
  if (!match) throw new Error('No token found in delivered email');
  return decodeURIComponent(match[1]!);
}

let registrations = 0;

/** Email is configured here, so a password account must verify before it can
 * sign in (V26): register, follow the emailed link, then sign in. */
async function registerVerified(
  email: string,
  password = 'first password value',
): Promise<{ cookie: string; csrf: string }> {
  const mail = stubResend();
  const remoteAddress = `127.0.2.${(registrations += 1)}`;
  const registration = await app!.inject({
    method: 'POST',
    payload: { email, password },
    remoteAddress,
    url: '/api/auth/register',
  });
  expect(registration.statusCode).toBe(202);
  const confirm = await app!.inject({
    method: 'POST',
    payload: { token: tokenFromEmail(mail.calls[0]!) },
    url: '/api/account/email/verify/confirm',
  });
  expect(confirm.statusCode).toBe(204);
  const login = await app!.inject({
    method: 'POST',
    payload: { email, password },
    remoteAddress,
    url: '/api/auth/login',
  });
  expect(login.statusCode).toBe(200);
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(null, { status: 200 }))),
  );
  return sessionCookies(login.headers);
}

type Mail = { html: string; subject: string; text: string; to: string[] };
const sent = (calls: string[]) => calls.map((call) => JSON.parse(call) as Mail);
const linkIn = (mail: Mail, page: string) =>
  new RegExp(`${page}\\?(?:id|token)=([\\w-]+)`).exec(mail.text)![1]!;

describe.skipIf(!app || !store)('emails about an account (ADR 0126)', () => {
  beforeEach(async () => resetTestDatabase(store!.pool));
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await app?.close();
  });

  const post = (
    url: string,
    payload: object,
    who?: { cookie: string; csrf: string },
    method: 'POST' | 'PUT' = 'POST',
  ) =>
    app!.inject({
      headers: who
        ? { cookie: who.cookie, 'x-csrf-token': who.csrf }
        : { 'x-time-zone': 'America/New_York' },
      method,
      payload,
      url,
    });

  it('applies independent choices only to the signed-in recipient and preserves legacy writes', async () => {
    const owner = await registerVerified('owner@example.com');
    const friend = await registerVerified('friend@example.com');
    const url = '/api/account/mail';
    const read = async (who: typeof owner): Promise<unknown> =>
      (await app!.inject({ url, headers: { cookie: who.cookie } })).json();
    for (const invalid of [
      {},
      { 'guest-link': 1 },
      { optional: true, driveRestored: false },
      { 'member-joined': false },
    ]) {
      expect((await post(url, invalid, owner, 'PUT')).statusCode).toBe(400);
    }
    await post(url, { optional: false }, owner, 'PUT');
    await Promise.all([
      post(url, { 'camera-added': true }, owner, 'PUT'),
      post(url, { driveRestored: false }, owner, 'PUT'),
    ]);
    expect(await read(owner)).toEqual({
      optional: false,
      'camera-added': true,
      'camera-removed': false,
      'member-removed': false,
      'guest-link': false,
      driveRestored: false,
      driveReminders: true,
    });
    expect(await read(friend)).toMatchObject({
      optional: true,
      driveRestored: true,
    });
    const user = await store!.findUserByEmail('owner@example.com');
    const delivery = stubResend();
    const tell = createTell(store!, config!, (error) => {
      throw error;
    });
    for (const kind of [
      'camera-added',
      'camera-removed',
      'member-removed',
      'guest-link',
    ] as const) {
      await tell({ userId: user!.id }, kind);
      const notice = await store!.addAccountNotice({
        userId: user!.id,
        kind,
        detail: [],
        browser: null,
      });
      expect(notice?.optionalMail).toBe(kind === 'camera-added');
      expect(
        await store!.findAccountNotice(user!.id, notice!.id),
      ).toMatchObject({ kind });
    }
    expect(sent(delivery.calls).map((message) => message.subject)).toEqual([
      'A camera was added to Beacon View',
    ]);
    await post(url, { optional: true }, owner, 'PUT');
    expect(await read(owner)).toMatchObject({
      optional: true,
      driveRestored: false,
    });
  });

  it('reports a browser that never signed in before, once, and only to its own account', async () => {
    const owner = await registerVerified('owner@example.com');
    const other = await registerVerified('other@example.com');
    const mail = stubResend();
    const signIn = (cookie?: string) =>
      app!.inject({
        headers: {
          'user-agent':
            'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Version/19.0 Mobile/15E148 Safari/604.1',
          'x-time-zone': 'America/New_York',
          ...(cookie ? { cookie } : {}),
        },
        method: 'POST',
        payload: {
          email: 'owner@example.com',
          password: 'first password value',
        },
        url: '/api/auth/login',
      });
    const phone = sessionCookies((await signIn()).headers);
    expect(sent(mail.calls)).toMatchObject([
      {
        subject: 'A new browser signed in to Beacon View',
        text: expect.stringMatching(
          /From Safari on iPhone\n.*(EST|EDT)/,
        ) as string,
        to: ['owner@example.com'],
      },
    ]);
    // Signing in again from it, also after signing out, says nothing.
    expect((await signIn(phone.cookie)).statusCode).toBe(200);
    expect(mail.calls).toHaveLength(1);

    const id = linkIn(sent(mail.calls)[0]!, 'account/notice');
    const open = (cookie?: string) =>
      app!.inject({
        ...(cookie ? { headers: { cookie } } : {}),
        method: 'GET',
        url: `/api/account/notices/${id}`,
      });
    expect((await open()).statusCode).toBe(401);
    expect((await open(other.cookie)).statusCode).toBe(404);
    expect((await open(owner.cookie)).json()).toMatchObject({
      browser: 'Safari on iPhone',
      kind: 'new-browser',
    });

    // What the page offers: every session but this one ends.
    const ended = await post('/api/account/sessions/end-others', {}, owner);
    expect(ended.json()).toEqual({ ended: 2 });
    expect((await open(phone.cookie)).statusCode).toBe(401);
    expect((await open(owner.cookie)).statusCode).toBe(200);
  });

  it('lets an invited person see, decline and report without an account', async () => {
    const owner = await registerVerified('owner@example.com');
    const mail = stubResend();
    const invite = () =>
      post(
        '/api/household/invitations',
        { cameraAccess: 'all', email: 'friend@example.com', role: 'viewer' },
        owner,
      );
    expect((await invite()).statusCode).toBe(201);
    const [invitation] = sent(mail.calls);
    expect(invitation!.text).toContain('From owner@example.com');
    const token = linkIn(invitation!, 'join');

    const preview = () => post('/api/household/invitations/preview', { token });
    expect((await preview()).json()).toMatchObject({
      access: 'See every camera',
      invitedBy: 'owner@example.com',
    });
    // Looking changed nothing.
    expect((await preview()).statusCode).toBe(200);

    const decline = (report: boolean) =>
      post('/api/household/invitations/decline', { report, token });
    expect((await decline(true)).statusCode).toBe(204);
    expect((await decline(true)).statusCode).toBe(400);
    expect((await preview()).statusCode).toBe(400);
    const friend = await registerVerified('friend@example.com');
    expect(
      (await post('/api/household/invitations/accept', { token }, friend))
        .statusCode,
    ).toBe(400);
    // Reported: this household cannot write to that address again.
    expect((await invite()).statusCode).toBe(409);
  });

  it('switches off only what may be switched off, and a failing provider stops nothing', async () => {
    const owner = await registerVerified('owner@example.com');
    const friend = await registerVerified('friend@example.com');
    expect(
      (await post('/api/account/mail', { optional: false }, owner, 'PUT'))
        .statusCode,
    ).toBe(204);
    const join = async () => {
      const invited = await post(
        '/api/household/invitations',
        { email: 'friend@example.com', role: 'admin' },
        owner,
      );
      return post(
        '/api/household/invitations/accept',
        { token: invited.json<{ token: string }>().token },
        friend,
      );
    };
    const remove = async () => {
      const list = await app!.inject({
        headers: { cookie: owner.cookie },
        method: 'GET',
        url: '/api/household/sharing',
      });
      const member = list
        .json<{ members: Array<{ email: string; id: string }> }>()
        .members.find((item) => item.email === 'friend@example.com')!;
      return app!.inject({
        headers: { cookie: owner.cookie, 'x-csrf-token': owner.csrf },
        method: 'DELETE',
        url: `/api/household/members/${member.id}`,
      });
    };
    const toOwner = (calls: string[]) =>
      sent(calls)
        .filter((mail) => mail.to[0] === 'owner@example.com')
        .map((mail) => mail.subject);
    const mail = stubResend();
    expect((await join()).statusCode).toBe(200);
    expect((await remove()).statusCode).toBe(204);
    expect(toOwner(mail.calls)).toEqual([
      'Someone joined your Beacon View household',
    ]);

    await post('/api/account/mail', { optional: true }, owner, 'PUT');
    expect((await join()).statusCode).toBe(200);
    const down = vi.fn(() => Promise.reject(new Error('provider down')));
    vi.stubGlobal('fetch', down);
    expect((await remove()).statusCode).toBe(204);
    expect(down).toHaveBeenCalledTimes(1);
  });
});
