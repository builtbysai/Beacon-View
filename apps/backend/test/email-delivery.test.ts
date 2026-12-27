import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  deliverHouseholdInvitation,
  ResendDeliveryError,
} from '../src/contact.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

const config = {
  RESEND_API_KEY: 're_test_key',
  RESEND_FROM: 'Beacon Security <security@example.com>',
  WEB_ORIGIN: 'https://beacon.example.com',
};

const access = {
  cameraCount: 2,
  cameraScope: 'selected',
  canFlip: false,
  canListen: true,
  canPause: false,
  canTalk: false,
};

describe('household invitation email delivery', () => {
  it('sends a code that a person can also paste', async () => {
    const fetchMock = vi.fn<
      (input: string | URL, init?: RequestInit) => Promise<Response>
    >(() => Promise.resolve(new Response(null, { status: 202 })));
    vi.stubGlobal('fetch', fetchMock);

    await deliverHouseholdInvitation(config, {
      expiresAt: new Date('2026-09-14T12:00:00.000Z'),
      invitedBy: 'owner@example.com',
      access: { ...access, role: 'guest' },
      timeZone: null,
      token: 'one-time-invitation-code',
      to: 'guest@example.com',
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.resend.com/emails',
      expect.objectContaining({ method: 'POST' }),
    );
    const request = fetchMock.mock.calls[0]![1]!;
    if (!request || typeof request.body !== 'string')
      throw new Error('Expected a serialized email request');
    const body = JSON.parse(request.body) as { text: string };
    expect(body.text).toContain('one-time-invitation-code');
    expect(body.text).toContain('https://beacon.example.com');
  });

  it('says who sent it, what it gives, until when, and how to decline (V28)', async () => {
    const fetchMock = vi.fn<
      (input: string | URL, init?: RequestInit) => Promise<Response>
    >(() => Promise.resolve(new Response(null, { status: 202 })));
    vi.stubGlobal('fetch', fetchMock);

    await deliverHouseholdInvitation(config, {
      expiresAt: new Date('2026-09-14T12:00:00.000Z'),
      invitedBy: 'owner@example.com',
      access: { ...access, role: 'viewer' },
      timeZone: null,
      token: 'one-time-invitation-code',
      to: 'guest@example.com',
    });

    const body = JSON.parse(fetchMock.mock.calls[0]![1]!.body as string) as {
      html: string;
      text: string;
    };
    for (const said of [
      'owner@example.com',
      'See 2 cameras. Also: listen',
      'September 14, 12:00 PM UTC',
      'answer=decline',
    ]) {
      expect(body.text).toContain(said);
      expect(body.html).toContain(said);
    }
  });

  it("surfaces provider failures to the invitation route, with Resend's own reason for diagnosis", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              message: 'Invalid `to` field.',
              name: 'validation_error',
            }),
            { status: 422 },
          ),
        ),
      ),
    );

    const attempt = deliverHouseholdInvitation(config, {
      expiresAt: new Date('2026-09-14T12:00:00.000Z'),
      invitedBy: 'owner@example.com',
      access: { ...access, role: 'viewer' },
      timeZone: null,
      token: 'one-time-invitation-code',
      to: 'viewer@example.com',
    });

    await expect(attempt).rejects.toBeInstanceOf(ResendDeliveryError);
    await expect(attempt).rejects.toMatchObject({
      reason: 'validation_error',
      status: 422,
    });
  });

  it('gives up on a provider that does not answer (V23)', async () => {
    const fetchMock = vi.fn<
      (input: string | URL, init?: RequestInit) => Promise<Response>
    >(() => Promise.resolve(new Response(null, { status: 202 })));
    vi.stubGlobal('fetch', fetchMock);

    await deliverHouseholdInvitation(config, {
      expiresAt: new Date('2026-09-14T12:00:00.000Z'),
      invitedBy: 'owner@example.com',
      access: { ...access, role: 'guest' },
      timeZone: null,
      token: 'one-time-invitation-code',
      to: 'guest@example.com',
    });

    expect(fetchMock.mock.calls[0]![1]!.signal).toBeInstanceOf(AbortSignal);
  });
});
