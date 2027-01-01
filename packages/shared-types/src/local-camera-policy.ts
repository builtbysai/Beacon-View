import type { LocalCameraProposal } from './device-integration.js';

// Accept a strict subset of URI syntax before any URL normalization. No DNS,
// alternate numeric forms, userinfo, escapes, query strings or fragments.
function privateHost(
  uri: unknown,
  scheme: 'https' | 'rtsp',
): string | undefined {
  if (typeof uri !== 'string' || uri.length > 1024) return;
  const match =
    /^(https|rtsp):\/\/([0-9.]+)(?::([1-9][0-9]{0,4}))?(?:\/[a-zA-Z0-9_.~-]+)+$/.exec(
      uri,
    );
  if (!match || match[1] !== scheme || Number(match[3] ?? 1) > 65535) return;
  if (uri.split('/').some((part) => part === '.' || part === '..')) return;
  const host = match[2]!;
  const parts = host.split('.');
  if (
    parts.length !== 4 ||
    parts.some(
      (part) => !/^(0|[1-9][0-9]{0,2})$/.test(part) || Number(part) > 255,
    )
  )
    return;
  const [first, second] = parts.map(Number);
  if (
    first === 10 ||
    (first === 172 && second! >= 16 && second! <= 31) ||
    (first === 192 && second === 168)
  )
    return host;
  return undefined;
}

/** Only return fixed diagnostic codes. A match grants no right to connect. */
export function assessLocalCamera(proposal: unknown) {
  if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal))
    return 'authorization-required';
  const input = proposal as Partial<LocalCameraProposal>;
  if (
    input.transport !== 'local-network' ||
    input.enrollment !== 'user-initiated-revocable' ||
    input.authorized !== true ||
    input.controlAuthenticated !== true ||
    input.streamAuthenticated !== true
  ) {
    return 'authorization-required';
  }
  if (input.redirected !== false) return 'redirect-denied';
  const host = privateHost(input.controlUri, 'https');
  if (!host || privateHost(input.streamUri, 'rtsp') !== host)
    return 'endpoint-denied';
  if (input.profile !== 'T' && input.profile !== 'S')
    return 'unsupported-profile';
  if (input.codec !== 'H.264') return 'unsupported-codec';
  return 'fixture-compatible';
}

function validatedSelection(candidate: unknown) {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate))
    return;
  const snapshot = { ...(candidate as LocalCameraProposal) };
  if (assessLocalCamera(snapshot) !== 'fixture-compatible') return;
  const { controlUri, streamUri, profile } = snapshot;
  return { controlUri, streamUri, profile };
}

/** One synthetic selection per fixture. Revocation retires this instance. */
export function createLocalCameraFixture() {
  let selection:
    | Pick<LocalCameraProposal, 'controlUri' | 'streamUri' | 'profile'>
    | undefined;
  let revoked = false;

  return {
    enroll(candidate: unknown, ownershipConfirmed: boolean) {
      if (revoked || selection || ownershipConfirmed !== true) return false;
      const result = validatedSelection(candidate);
      if (!result) return false;
      selection = result;
      return true;
    },

    authorize(candidate: unknown, capability: unknown) {
      if (!selection || capability !== 'live-video') return false;
      const input = validatedSelection(candidate);
      if (!input) return false;
      return (
        input.controlUri === selection.controlUri &&
        input.streamUri === selection.streamUri &&
        input.profile === selection.profile
      );
    },

    revoke() {
      selection = undefined;
      revoked = true;
    },
  };
}
