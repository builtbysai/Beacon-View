/** A single display convention for temporary pairing codes. Server expiry is authoritative. */
export function pairingTime(expiresAt: number, now: number) {
  const valid = Number.isFinite(expiresAt);
  const seconds = valid ? Math.max(0, Math.ceil((expiresAt - now) / 1000)) : 0;
  return {
    expired: !valid || expiresAt <= now,
    remaining: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`,
  };
}
