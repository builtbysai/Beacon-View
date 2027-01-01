import type { DriveRecording } from '../drive-recording';
export const DRIVE_READY: DriveRecording = {
  connect: () => undefined,
  connecting: false,
  connectError: '',
  refresh: () => undefined,
  report: () => undefined,
  state: 'ready',
};
