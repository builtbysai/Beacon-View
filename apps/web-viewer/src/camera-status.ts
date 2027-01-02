export interface CameraAvailability {
  online: boolean;
  enabled: boolean;
  credentialRevoked: boolean;
  privacyMode?: boolean;
  streaming: boolean;
}

export function needsAttention(camera: CameraAvailability) {
  const status = cameraStatus(camera);
  // Missing presence alone is not evidence of an outage.
  return (
    camera.credentialRevoked === true ||
    camera.enabled === false ||
    (camera.online === false &&
      camera.enabled === true &&
      status.tone !== 'privacy')
  );
}

export function cameraStatus(camera: CameraAvailability, localBrowser = false) {
  if (camera.credentialRevoked)
    return {
      label: 'Pair again',
      hint: 'Access removed',
      tone: 'warning',
      available: false,
      explanation:
        'Camera access was removed. Pair this device again to reconnect.',
    };
  if (!camera.enabled)
    return {
      label: 'Disabled',
      hint: 'Check settings',
      tone: 'offline',
      available: false,
      explanation: 'Camera access is disabled. Check this device’s settings.',
    };
  if (camera.privacyMode)
    return {
      label: 'Privacy on',
      hint: 'Viewing blocked',
      tone: 'privacy',
      available: false,
      explanation:
        'Live viewing is blocked. Capture stops when the device receives privacy mode.',
    };
  if (camera.online !== true && camera.online !== false)
    return {
      label: 'Status unknown',
      hint: 'Connection unknown',
      tone: 'offline',
      available: false,
      explanation: 'Camera connection status is unavailable.',
    };
  if (!camera.online)
    return {
      label: 'Offline',
      hint: localBrowser ? 'Resume here' : 'Check connection',
      tone: 'offline',
      available: false,
      explanation: localBrowser
        ? 'Open Camera Mode on this browser to start the camera again.'
        : 'Check the camera’s power and internet connection.',
    };
  if (camera.streaming)
    return {
      label: 'In use',
      hint: 'Ready to view',
      tone: 'streaming',
      available: true,
      explanation: 'Open the live view to see this camera.',
    };
  return {
    label: 'Ready',
    hint: 'Ready to view',
    tone: 'online',
    available: true,
    explanation: 'Open the live view to see this camera.',
  };
}
