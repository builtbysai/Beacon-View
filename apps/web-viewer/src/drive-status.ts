import { request } from './api';

export interface DriveStatus {
  connected: boolean;
  configured: boolean;
  recordingsConnected: boolean;
  /** Google stopped accepting the connection (expired or revoked). */
  expired?: boolean;
  providerEmail: string | null;
  updatedAt: string | null;
}

export async function readDriveStatus() {
  const status = await request<DriveStatus>('/api/drive/status');
  if (
    !status ||
    typeof status.configured !== 'boolean' ||
    typeof status.connected !== 'boolean' ||
    typeof status.recordingsConnected !== 'boolean' ||
    (status.expired !== undefined && typeof status.expired !== 'boolean') ||
    (status.providerEmail !== null &&
      typeof status.providerEmail !== 'string') ||
    (status.updatedAt !== null && typeof status.updatedAt !== 'string') ||
    (!status.connected && status.recordingsConnected) ||
    (status.connected && status.expired)
  )
    throw new Error('Unknown Google Drive status. Please retry.');
  return status;
}
