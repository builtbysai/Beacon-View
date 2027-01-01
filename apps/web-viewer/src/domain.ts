import type { CameraUseCase } from './camera-use-case';

export interface User {
  id: string;
  email: string;
  avatarUrl?: string | null;
  emailVerified?: boolean;
  googleLinked?: boolean;
  hasPassword?: boolean;
  hasPasskeys?: boolean;
}

export type HouseholdRole = 'owner' | 'admin' | 'viewer' | 'guest';

export interface HouseholdSession {
  id: string;
  role: HouseholdRole;
}

/** An incomplete or unrecognized server response grants no workspace role. */
export function validatedHouseholdSession(
  value: unknown,
): HouseholdSession | null {
  if (!value || typeof value !== 'object') return null;
  const { id, role } = value as { id?: unknown; role?: unknown };
  if (
    typeof id !== 'string' ||
    !id.trim() ||
    (role !== 'owner' &&
      role !== 'admin' &&
      role !== 'viewer' &&
      role !== 'guest')
  )
    return null;
  return { id, role };
}

export interface Camera {
  id: string;
  deviceId: string;
  deviceName: string;
  name: string;
  online: boolean;
  platform: 'android' | 'browser';
  facing: string;
  enabled: boolean;
  streaming: boolean;
  viewerCount: number;
  lastSeenAt: string | null;
  credentialRevoked: boolean;
  capabilities?: Record<string, boolean | number | string>;
  availability?: string;
  privacyMode?: boolean;
  sourceKey?: string;
  /** Owner/admin, or whoever personally paired this camera. */
  canRemove?: boolean;
  /** A viewer/guest can always drop their own access to a camera someone
   * else shared with them. */
  canLeave?: boolean;
  canListen?: boolean;
  canTalk?: boolean;
  canFlip?: boolean;
  canPause?: boolean;
  /** What the camera is for (ADR 0084). */
  useCase?: CameraUseCase;
}

export interface Device {
  id: string;
  name: string;
  platform: 'android' | 'browser';
  deviceType: string;
  online: boolean;
  lastSeenAt: string | null;
  revoked: boolean;
  enabled: boolean;
  privacyMode?: boolean;
  softwareVersion?: string | null;
  batteryPercent?: number | null;
  batteryCharging?: boolean | null;
  thermalStatus?: string | null;
  healthReportedAt?: string | null;
  capabilities?: Record<string, boolean | number | string>;
  canRemove?: boolean;
}
