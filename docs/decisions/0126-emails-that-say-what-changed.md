# ADR 0126: Emails that say what changed

- Status: Accepted (2026-12-27)

## Context

Beacon View sent eight plain-text emails with machine-style times. A password change named no browser and offered no way
to act. Nobody was told about a new sign-in, a connected Google account, someone joining, or a camera being added or
removed. An invitation did not say what it gave and could only be ignored. Drive reminders did not say what was lost, and
the server monitor reported only the first of several failures.

## Decision

- **One design.** Every email uses "The Statement", the layout the owner chose, in Beacon View's own colours: one large
  sentence, one button, the facts below. Each has a text version with the same facts and links. The only image is the
  product's logo, the same file for everyone.
- **Facts, not guesses.** Times are in the reader's time zone, which the browser reports with its requests. The browser is
  named as it names itself. No place is given: the service does not look one up.
- **Always sent:** password changed or added, Google connected, a new browser signed in, someone joined the household,
  account deleted.
- **Optional, with one switch in Settings, Alerts:** someone removed, a guest link made, a camera added or removed.
  Household emails go to the household's owner.
- **A new browser** is one that lacks a random cookie from an earlier sign-in to that account. Only a hash is kept, on the
  session record. The cookie opens nothing. Sessions from before this change count as the same browser if they describe
  themselves the same way.
- **"This wasn't me"** opens the change after signing in, with steps to secure the account. The id in the link is not a
  key: another account is told it is not theirs, and nothing happens until a button is pressed.
- **Invitations** name who invites, what they give and until when. Whoever holds the link can decline, or decline and
  report, without an account, by pressing a button. A report tells the operator and stops that household from inviting that
  address again. It does not hide the address or block other households.
- **Drive:** the email says new clips are not being saved, when the last one was, and offers Reconnect Drive. Three
  reminders, five days apart, replace five at three days. One email confirms when it is connected again.
- **Server alerts** are separate from customer emails. Everything that fails together is one incident; an unsent email is
  tried again.

## Consequences

- Migration 0041 adds `account_notices`, two columns on sessions, two on invitations and one on users. The release before
  runs with it in place.
- Notices are deleted after 90 days, like security records.
- An email that the provider refuses is logged, not retried, except for Drive reminders and server alerts.
- A browser that clears its cookies is reported as new at its next sign-in.
