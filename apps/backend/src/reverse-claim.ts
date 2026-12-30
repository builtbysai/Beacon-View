type Binding = Readonly<{
  householdId: string;
  requesterId: string;
  sourceKey: string;
  name: string;
}>;

type Window = Readonly<{ expiresAt: number }>;
export type ReverseClaim = Window &
  (
    | { readonly state: 'pending' }
    | { readonly state: 'requested'; readonly binding: Binding }
    | { readonly state: 'claimed'; readonly deviceId: string }
    | { readonly state: 'expired' | 'cancelled' | 'rejected' }
  );

// Inputs are server decisions from a locked transaction, never HTTP payloads.
// proofVerified must bind the initiating installation, tab and claim.
type Decision =
  | { type: 'request'; authorized: boolean; binding: Binding }
  | { type: 'cancel' | 'reject'; proofVerified: boolean }
  | {
      type: 'claim';
      proofVerified: boolean;
      reauthorized: boolean;
      deviceId: string;
    };

export function pendingClaim(
  now: number,
  minutes: 5 | 10 | 15 = 5,
): ReverseClaim {
  const expiresAt = now + minutes * 60000;
  if (
    ![5, 10, 15].includes(minutes) ||
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(expiresAt)
  )
    throw new RangeError('Invalid pairing window');
  return { state: 'pending', expiresAt };
}

/** Null denies a transition. The caller retains the prior row on denial. */
export function transitionClaim(
  claim: ReverseClaim,
  now: number,
  action: Decision,
): ReverseClaim | null {
  if (claim.state !== 'pending' && claim.state !== 'requested') return null;
  const { expiresAt } = claim;
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(expiresAt))
    return null;
  if (now >= expiresAt) return { state: 'expired', expiresAt };
  if (action.type === 'request') {
    const { householdId, requesterId, sourceKey, name } = action.binding;
    if (
      claim.state !== 'pending' ||
      action.authorized !== true ||
      ![householdId, requesterId, sourceKey, name].every(
        (value) => typeof value === 'string' && value.trim(),
      )
    )
      return null;
    return {
      state: 'requested',
      expiresAt,
      binding: { householdId, requesterId, sourceKey, name },
    };
  }
  if (action.proofVerified !== true) return null;
  if (action.type === 'cancel') return { state: 'cancelled', expiresAt };
  if (claim.state !== 'requested') return null;
  if (action.type === 'reject') return { state: 'rejected', expiresAt };
  if (
    action.type !== 'claim' ||
    action.reauthorized !== true ||
    !action.deviceId.trim()
  )
    return null;
  return { state: 'claimed', expiresAt, deviceId: action.deviceId };
}
