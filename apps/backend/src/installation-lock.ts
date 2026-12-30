import type { PoolClient } from 'pg';

// Serialize every enrollment direction before taking claim or household locks.
// UUID text may arrive with different casing for the same database identity.
export async function lockInstallation(
  client: PoolClient,
  installationId: string,
) {
  await client.query(
    'SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text,0))',
    [installationId],
  );
}
