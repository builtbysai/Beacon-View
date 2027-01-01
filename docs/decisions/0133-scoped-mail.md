# Scoped email API release for #226

This branch is an API-only release based on 312519d89cb8df85b31e8f3a7f7316233e3c0cc2.
Keep it out of main. The canonical migration is 0045 on the source draft.
Drizzle uses the latest applied timestamp. The extra scoped row at 1798744011265
falls between 0043 (1798744011264) and passkey 0044 (1798756331411).
This leaves an extra ledger row and a different physical column order on upgraded
databases. Compare timestamps and SQL hashes, never row numbers or column positions.

1. Before a separately authorized release, verify the API baseline, tested restore
   point, and exact journal through 0043. Require both passkey tables and all six
   new columns to be absent. Stop on drift. Serialize migrations and use a short
   lock timeout. The ALTER statements require an exclusive users table lock.
2. Run the pinned scoped backend db:migrate once, then db:verify. Require exactly
   one scoped row with the SQL file hash, no later entries, and neither
   account_passkeys nor passkey_ceremonies. Check information_schema.columns on
   public.users. camera_added_mail, camera_removed_mail, member_removed_mail and
   guest_link_mail must be nullable boolean with no default. drive_reminders and
   drive_restored must be non-null boolean default true. Stop on any mismatch.
   IF NOT EXISTS alone cannot detect an incompatible pre-existing column.
3. Quiesce optional senders during cutover. Replace every API and reminder worker
   with the scoped build before exposing category writes. Verify health and use
   synthetic, delivery-disabled checks. Legacy optional writes reset all four
   household overrides and preserve Drive choices. Release the reviewed viewer
   separately. Push settings remain independent.
4. For rollback retain the schema and ledger. Stop granular writes and pause
   optional household and Drive delivery before running 312519d. It ignores
   overrides and Drive opt-outs. Reconcile any legacy writes before re-enabling
   delivery. If suppression is unavailable, keep the preference-aware sender
   and roll forward.
5. Before a future main upgrade require the exact scoped schema and history,
   unchanged canonical 0044 and idempotent 0045, with PASSKEYS_ENABLED=false.
   Run the normal full journal. Verify both passkey tables, all six definitions,
   preserved preferences and exactly one hash-matching row per canonical
   timestamp including 1798756331411 and 1798773253962. Repeat migration and
   verify no new rows. Never stamp, delete or skip migrations. Rehearse again
   if the candidate journal or migrator changes.
