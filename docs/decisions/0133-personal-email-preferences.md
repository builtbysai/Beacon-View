# 0133 - Personal email preferences

This amends ADRs 0126 and 0116. Each recipient controls camera additions, camera removals,
member removals, guest link creation, Drive reconnect reminders and Drive restoration separately.
The household owner remains the recipient for household notices. Mandatory and requested mail
bypass these choices. Recording activity and detecting expired connections continue when muted.

Migration 0045 adds nullable household overrides that inherit optional_mail, plus independent
Drive booleans defaulting to true. GET /api/account/mail reports optional as true only when all
four household choices are on. A legacy PUT resets their overrides and updates the fallback.
A category PUT updates only supplied booleans in one statement. Drive restoration still requires
a previous reminder. Skipped deliveries do not advance the reminder schedule.

Apply the migration before updating the API, then update the viewer. Older servers ignore the
new fields and cannot enforce granular opt-outs. Keep the additive columns on rollback and
pause optional sends if reverting to an older sender.
