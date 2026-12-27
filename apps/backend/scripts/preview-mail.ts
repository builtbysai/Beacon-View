// Writes every email with made-up details, as HTML and as text, into the folder given. Sends nothing.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  accountDeletedMail,
  driveBackMail,
  driveExpiredMail,
  invitationMail,
  NOTICES,
  noticeMail,
  operatorMail,
  requestedMail,
  type NoticeKind,
} from '../src/account-mail.js';

const output = process.argv[2];
if (!output) throw new Error('usage: preview-mail <folder> [origin]');
const origin = process.argv[3] ?? 'https://view.example.test';
await mkdir(output, { recursive: true });
const to = 'sam@example.test';
const timeZone = 'America/New_York';
const from = { browser: 'Chrome on Windows', timeZone };
const hours = (count: number) => new Date(Date.now() + count * 3_600_000);
const token = 'preview-not-a-valid-token';
const access = {
  cameraCount: 2,
  cameraScope: 'selected',
  canFlip: false,
  canListen: true,
  canPause: false,
  canTalk: true,
  role: 'viewer',
};
const details: Partial<Record<NoticeKind, string[]>> = {
  'camera-added': ['Front door'],
  'camera-removed': ['Front door', 'Removed by sam@example.test'],
  'guest-link': [
    'Named Dog sitter',
    '1 camera, for 24 hours',
    'Made by sam@example.test',
  ],
  'member-joined': ['jordan@example.test', 'Role: viewer'],
  'member-removed': ['jordan@example.test', 'Removed by sam@example.test'],
};
const asked = { from, origin, to };
const mails = {
  verify: requestedMail('verify', { ...asked, expiresAt: hours(24), token }),
  recover: requestedMail('recover', { ...asked, expiresAt: hours(1), token }),
  'recover-google': requestedMail('recover-google', asked),
  invitation: invitationMail({
    access,
    expiresAt: hours(48),
    invitedBy: 'jordan@example.test',
    origin,
    timeZone,
    to,
    token,
  }),
  'account-deleted': accountDeletedMail(asked),
  'drive-expired': driveExpiredMail({
    expiredAt: hours(-3),
    lastClipAt: hours(-5),
    origin,
    remaining: 2,
    timeZone,
    to,
  }),
  'drive-back': driveBackMail({ origin, timeZone, to }),
  contact: operatorMail({
    body: 'The live view stops after a minute on my tablet.',
    details: ['Name: Jordan', 'Email: jordan@example.test'],
    origin,
    subject: '[Beacon contact] Live view stops',
    title: 'Live view stops',
  }),
  ...Object.fromEntries(
    (Object.keys(NOTICES) as NoticeKind[]).map((kind) => [
      kind,
      noticeMail(kind, {
        ...asked,
        at: new Date(),
        detail: details[kind] ?? [],
        id: '00000000-0000-4000-8000-000000000000',
      }),
    ]),
  ),
};
for (const [name, mail] of Object.entries(mails)) {
  await writeFile(join(output, `${name}.html`), mail.html);
  await writeFile(
    join(output, `${name}.txt`),
    `Subject: ${mail.subject}\n\n${mail.text}`,
  );
}
console.log(`${Object.keys(mails).length} emails in ${output}`);
