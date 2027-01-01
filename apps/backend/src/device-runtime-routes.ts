import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import { isCameraOnline } from './camera-presentation.js';
import type { HouseholdEventHub } from './household-events.js';
import {
  cameraParameterSchema,
  heartbeatSchema,
  motionEventSchema,
  prepareCredentialRotationSchema,
  privacyModeSchema,
} from './http-schemas.js';
import type { RateLimiter } from './rate-limit.js';
import { generateToken, hashSecret } from './security.js';
import { unauthorized, type SessionAuth } from './session-auth.js';
import type { SignalingHub } from './signaling.js';
import type { MilestoneStore } from './store.js';

/** A camera swaps its credential once it is this old (V22). */
const CREDENTIAL_ROTATION_AGE_MS = 30 * 24 * 60 * 60 * 1_000;
const CREDENTIAL_PENDING_TTL_MS = 15 * 60 * 1_000;
const HOUR_MS = 60 * 60 * 1_000;

interface DeviceRuntimeRouteDependencies {
  auth: SessionAuth;
  householdEvents: HouseholdEventHub;
  limiter: RateLimiter;
  signaling: SignalingHub;
  store: MilestoneStore;
}

export function registerDeviceRuntimeRoutes(
  app: FastifyInstance,
  dependencies: DeviceRuntimeRouteDependencies,
): void {
  const { auth, householdEvents, limiter, signaling, store } = dependencies;
  const { authenticateHouseholdAdminStateChange } = auth;

  app.delete('/api/cameras/:cameraId/credential', async (request, reply) => {
    const session = await authenticateHouseholdAdminStateChange(request, reply);
    if (!session) return;
    const parsed = cameraParameterSchema.safeParse(request.params);
    if (!parsed.success) {
      return reply.code(404).send({ error: 'Camera not found' });
    }
    const householdCameras = await store.listCameras(session.householdId);
    const ownedCamera = householdCameras.find(
      (camera) => camera.publicCameraId === parsed.data.cameraId,
    );
    const revokedCameraId = ownedCamera
      ? await store.revokeDevice(
          session.householdId,
          ownedCamera.publicDeviceId,
        )
      : null;
    if (!revokedCameraId) {
      return reply.code(404).send({ error: 'Camera not found' });
    }
    for (const camera of householdCameras.filter(
      (camera) => camera.publicDeviceId === ownedCamera!.publicDeviceId,
    )) {
      signaling.disconnectCamera(camera.publicCameraId, 'device_revoked');
    }
    await store.audit({
      cameraId: revokedCameraId,
      eventType: 'device_credential_revoked',
      householdId: session.householdId,
      ipAddress: request.ip,
      success: true,
      userId: session.userId,
    });
    householdEvents.publish(session.householdId, {
      cameraId: parsed.data.cameraId,
      type: 'device-credential-revoked',
    });
    return reply.code(204).send();
  });

  // A camera swaps its credential about monthly (V22). The device presents its
  // current credential; the answer is the new one, or 204 when none is due.
  app.post('/api/device/credential/rotate', async (request, reply) => {
    const authorization = request.headers.authorization;
    const token = authorization?.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length)
      : '';
    if (!token) return unauthorized(reply);
    const currentHash = hashSecret(token);
    const identity = await store.findDeviceByCredential(currentHash);
    if (!identity) return unauthorized(reply);
    const replacement = generateToken();
    const rotated = await store.rotateDeviceCredential({
      currentHash,
      maxAgeMs: CREDENTIAL_ROTATION_AGE_MS,
      newHash: hashSecret(replacement),
      now: new Date(),
    });
    if (!rotated) return reply.code(204).send();
    await store.audit({
      eventType: 'device_credential_rotated',
      householdId: rotated.householdId,
      ipAddress: request.ip,
      metadata: { deviceId: rotated.publicDeviceId },
      success: true,
    });
    reply.header('Cache-Control', 'no-store');
    return reply.code(201).send({ credential: replacement });
  });

  // V2 rotation: the camera securely persists a locally generated candidate
  // before preparing it. Preparation never changes the current bearer.
  // A lost reply is safe; only a candidate proof may commit it.
  app.post('/api/device/credential/prepare', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!limiter.take(`credential-prepare:${request.ip}`, 120, HOUR_MS))
      return reply.code(429).send({ error: 'Too many requests' });
    const token = request.headers.authorization?.startsWith('Bearer ')
      ? request.headers.authorization.slice('Bearer '.length)
      : '';
    if (!token || token.length > 128) return unauthorized(reply);
    const parsed = prepareCredentialRotationSchema.safeParse(request.body);
    if (!parsed.success)
      return reply.code(400).send({ error: 'Invalid replacement credential' });
    const status = await store.prepareDeviceCredentialRotation({
      currentHash: hashSecret(token),
      candidateHash: hashSecret(parsed.data.nextCredential),
      now: new Date(),
      maxAgeMs: CREDENTIAL_ROTATION_AGE_MS,
      pendingTtlMs: CREDENTIAL_PENDING_TTL_MS,
    });
    if (status === 'unauthorized') return unauthorized(reply);
    if (status === 'conflict')
      return reply.code(409).send({ error: 'Credential preparation conflict' });
    if (status === 'not-due') return reply.code(204).send();
    return reply.code(201).send({ prepared: true });
  });

  app.post('/api/device/credential/commit', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!limiter.take(`credential-commit:${request.ip}`, 120, HOUR_MS))
      return reply.code(429).send({ error: 'Too many requests' });
    const candidate = request.headers.authorization?.startsWith('Bearer ')
      ? request.headers.authorization.slice('Bearer '.length)
      : '';
    if (
      !prepareCredentialRotationSchema.safeParse({ nextCredential: candidate })
        .success
    )
      return unauthorized(reply);
    const committed = await store.commitDeviceCredentialRotation({
      candidateHash: hashSecret(candidate),
      now: new Date(),
    });
    return committed ? reply.code(204).send() : unauthorized(reply);
  });

  app.post('/api/device/heartbeat', async (request, reply) => {
    const health = heartbeatSchema.safeParse(request.body);
    if (!health.success)
      return reply.code(400).send({ error: 'Invalid device health' });
    const authorization = request.headers.authorization;
    const token = authorization?.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length)
      : '';
    if (!token) return unauthorized(reply);
    const credentialHash = hashSecret(token);
    const identity = await store.findDeviceByCredential(credentialHash);
    if (!identity) return unauthorized(reply);
    const now = new Date();
    const presenceChanged = !isCameraOnline(identity.lastSeenAt, now);
    // A non-empty health report is a snapshot. Missing sensors must become
    // unknown rather than inheriting another sensor's fresh timestamp.
    const healthReported =
      health.data.batteryPercent !== undefined ||
      health.data.thermalStatus !== undefined;
    const healthChanged =
      healthReported &&
      ((health.data.batteryPercent ?? null) !== identity.batteryPercent ||
        (health.data.batteryCharging ?? null) !== identity.batteryCharging ||
        (health.data.thermalStatus ?? null) !== identity.thermalStatus);
    const cameraId = await store.heartbeat(
      credentialHash,
      now,
      health.data.batteryPercent === undefined &&
        health.data.thermalStatus === undefined
        ? undefined
        : {
            ...(health.data.batteryPercent === undefined
              ? {}
              : {
                  batteryPercent: health.data.batteryPercent,
                  batteryCharging: health.data.batteryCharging!,
                }),
            ...(health.data.thermalStatus === undefined
              ? {}
              : { thermalStatus: health.data.thermalStatus }),
          },
    );
    if (!cameraId) return unauthorized(reply);
    const recovered = await store.recordDeviceRecoveredIfOffline({
      cameraId,
      householdId: identity.householdId,
      publicDeviceId: identity.publicDeviceId,
      now,
    });
    if (presenceChanged || healthChanged) {
      householdEvents.publish(identity.householdId, {
        cameraId: identity.publicCameraId,
        type: 'camera-presence-changed',
      });
    }
    if (recovered) {
      householdEvents.publish(identity.householdId, {
        type: 'device-management-changed',
      });
    }
    return reply.code(204).send();
  });

  app.post(
    '/api/device/cameras/:cameraId/motion-events',
    async (request, reply) => {
      const authorization = request.headers.authorization;
      const token = authorization?.startsWith('Bearer ')
        ? authorization.slice('Bearer '.length)
        : '';
      const parameters = cameraParameterSchema.safeParse(request.params);
      const body = motionEventSchema.safeParse(request.body);
      if (!token) return unauthorized(reply);
      if (!parameters.success || !body.success) {
        return reply.code(400).send({ error: 'Invalid motion event' });
      }
      const result = await store.createMotionEvent({
        confidence: body.data.confidence,
        categories: body.data.categories ?? [],
        credentialHash: hashSecret(token),
        now: new Date(),
        publicCameraId: parameters.data.cameraId,
      });
      if (!result) {
        // Privacy/source restrictions suppress a report without revoking the
        // device's registration. Never tell Android to discard a valid pairing.
        const device = await store.findDeviceByCredential(hashSecret(token));
        if (!device) return unauthorized(reply);
        return reply
          .code(409)
          .send({ error: 'Motion reporting is paused or unavailable' });
      }
      if (!result.created) return reply.code(204).send();
      householdEvents.publish(result.householdId, {
        cameraId: parameters.data.cameraId,
        type: 'motion-event-created',
      });
      // Best-effort: a missed auto-recording (Drive not connected, or one
      // already in flight for this camera) never fails the motion report
      // itself -- the event is already committed above either way.
      const recording =
        result.recordOnMotion && result.motionEventId
          ? await store.createMotionTriggeredRecording({
              cameraSourceId: result.cameraSourceId,
              householdId: result.householdId,
              motionEventId: result.motionEventId,
              ownerId: result.ownerId,
            })
          : null;
      return reply.code(201).send({
        created: true,
        ...(recording ? { recordingId: recording.recordingId } : {}),
      });
    },
  );

  app.put('/api/device/privacy', async (request, reply) => {
    const authorization = request.headers.authorization;
    const token = authorization?.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length)
      : '';
    const body = privacyModeSchema.safeParse(request.body);
    const identity = token
      ? await store.findDeviceByCredential(hashSecret(token))
      : null;
    if (!identity) return unauthorized(reply);
    if (!body.success) {
      return reply.code(400).send({ error: 'Invalid privacy mode request' });
    }
    const deviceId = await store.setPrivacyMode(
      identity.householdId,
      identity.publicDeviceId,
      body.data.enabled,
    );
    if (!deviceId) return unauthorized(reply);
    const cameras = await store.listCameras(identity.householdId);
    for (const camera of cameras.filter(
      (candidate) => candidate.publicDeviceId === identity.publicDeviceId,
    )) {
      signaling.setPrivacyMode(camera.publicCameraId, body.data.enabled);
    }
    await store.audit({
      cameraId: deviceId,
      eventType: body.data.enabled ? 'privacy_enabled' : 'privacy_disabled',
      householdId: identity.householdId,
      ipAddress: request.ip,
      success: true,
    });
    householdEvents.publish(identity.householdId, {
      type: 'device-management-changed',
    });
    return reply.code(200).send({ privacyMode: body.data.enabled });
  });

  const disconnectRegistration = async (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => {
    const authorization = request.headers.authorization;
    const token = authorization?.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length)
      : '';
    const identity = token
      ? await store.findDeviceByCredential(hashSecret(token))
      : null;
    if (!identity) return unauthorized(reply);
    const cameras = (await store.listCameras(identity.householdId)).filter(
      (camera) => camera.publicDeviceId === identity.publicDeviceId,
    );
    const device = (await store.listDevices(identity.householdId)).find(
      (candidate) => candidate.publicDeviceId === identity.publicDeviceId,
    );
    const revoked = await store.revokeDevice(
      identity.householdId,
      identity.publicDeviceId,
    );
    if (!revoked) return reply.code(404).send({ error: 'Device not found' });
    for (const camera of cameras) {
      signaling.disconnectCamera(camera.publicCameraId, 'device_revoked');
    }
    await store.audit({
      eventType: 'device_self_disconnected',
      householdId: identity.householdId,
      ipAddress: request.ip,
      ...(device ? { metadata: { deviceName: device.name } } : {}),
      success: true,
    });
    householdEvents.publish(identity.householdId, {
      type: 'device-management-changed',
    });
    return reply.code(204).send();
  };

  // POST with an explicit JSON body is the primary Android path. Keep DELETE
  // for older camera builds, but both operations now preserve the device row
  // so an owner can issue a device-bound re-pairing code.
  app.post('/api/device/disconnect', disconnectRegistration);
  app.delete('/api/device/registration', disconnectRegistration);
}
