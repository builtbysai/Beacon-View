import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { InvitationAnswerPage } from './InvitationAnswerPage';
import { NoticePage } from './NoticePage';

function stubServer(answers: Record<string, unknown>) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${path}`);
      const answer = answers[path];
      return Promise.resolve(
        new Response(answer ? JSON.stringify(answer) : null, {
          status: answer ? 200 : 204,
        }),
      );
    }),
  );
  return calls;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/');
});

it('answers an invitation only when a button is pressed', async () => {
  const calls = stubServer({
    '/api/household/invitations/preview': {
      access: 'See 2 cameras',
      expiresAt: '2026-12-29T14:00:00Z',
      invitedBy: 'jordan@example.test',
      invitedEmail: 'sam@example.test',
    },
  });
  window.history.replaceState({}, '', '/join?token=abc&answer=decline');
  render(<InvitationAnswerPage />);
  await screen.findByText('From jordan@example.test');
  expect(calls).toEqual(['POST /api/household/invitations/preview']);
  fireEvent.click(screen.getByRole('button', { name: 'Decline and report' }));
  await screen.findByText('Invitation declined and reported.');
  expect(calls).toContain('POST /api/household/invitations/decline');
});

it('signs nobody out until the owner asks', async () => {
  const id = '00000000-0000-4000-8000-000000000000';
  const calls = stubServer({
    [`/api/account/notices/${id}`]: {
      at: '2026-12-27T14:00:00Z',
      browser: 'Safari on iPhone',
      detail: [],
      kind: 'new-browser',
      title: 'A new browser signed in.',
    },
    '/api/account/sessions': { sessions: [] },
  });
  render(
    <NoticePage
      id={id}
      email="sam@example.test"
      onDone={() => undefined}
      onSignedOut={() => undefined}
    />,
  );
  await screen.findByText('From Safari on iPhone');
  expect(calls.filter((call) => !call.startsWith('GET'))).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Sign out others' }));
  await screen.findByText('Every other browser was signed out.');
  expect(calls).toContain('POST /api/account/sessions/end-others');
});
