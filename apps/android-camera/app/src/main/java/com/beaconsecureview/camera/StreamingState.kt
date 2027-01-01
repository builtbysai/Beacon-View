package com.beaconsecureview.camera

enum class DeviceLifecycle {
    Pairing,
    Registering,
    Offline,
    Online,
    Streaming,
    Idle,
    Disabled,
    Revoked,
    Deleted,
    AuthenticationRequired,
    Reconnecting,
    Updating,
    Error,
}

enum class CameraSourceLifecycle {
    Registered,
    Available,
    Unavailable,
    Enabled,
    Disabled,
    Idle,
    Streaming,
    Switching,
    PermissionRequired,
    Removed,
    Error,
}

enum class PairingLifecycle {
    Pending,
    Waiting,
    Accepted,
    Completed,
    Expired,
    Cancelled,
}

enum class StreamingState {
    Ready,
    Connecting,
    Connected,
    Reconnecting,
    Offline,
    Failed,
    PermissionRequired,
}

internal fun cameraInventoryIssue(sourceCount: Int?): CameraStartIssue? =
    when {
        sourceCount == null -> CameraStartIssue.Capture
        sourceCount == 0 -> CameraStartIssue.NoCamera
        else -> null
    }

enum class CameraStartIssue(val guidance: String) {
    NoCamera("Android found no usable camera. Check camera access in Settings or try a device with a camera."),
    Capture("Camera couldn’t start. Close other camera apps, check camera access in Settings, then retry."),
    Service("Camera service couldn’t start. Keep Beacon open, check camera and notification permissions in Settings, then retry."),
    Registration("Can’t register this camera yet. Check your connection. Beacon will retry automatically."),
    NoSources("No cameras are shared. Check this device’s camera settings, then retry."),
}

data class CameraRuntimeState(
    val device: DeviceLifecycle = DeviceLifecycle.Offline,
    val activeViewers: Int = 0,
    val energyLabel: String = "",
    val retryAttempt: Int = 0,
    val startIssue: CameraStartIssue? = null,
    val cameraEnabled: Boolean = false,
    val diagnostic: String = "Camera service stopped",
    val cameras: List<RegisteredCameraSource> = emptyList(),
    val selectedCameraId: String? = null,
    val sourceLifecycle: CameraSourceLifecycle = CameraSourceLifecycle.Registered,
    val batteryOptimizationRestricted: Boolean = false,
    val pairingRequired: Boolean = false,
    val privacyMode: Boolean = false,
    val privacyChangePending: Boolean = false,
    val privacySyncPending: Boolean = false,
    val recordingActive: Boolean = false,
)

data class RegisteredCameraSource(
    val id: String,
    val sourceKey: String,
    val name: String,
    val facing: String,
)

fun deviceStateFor(
    signalingOnline: Boolean,
    activeViewers: Int,
    enabled: Boolean,
): DeviceLifecycle =
    when {
        !enabled -> DeviceLifecycle.Disabled
        !signalingOnline -> DeviceLifecycle.Offline
        activeViewers > 0 -> DeviceLifecycle.Streaming
        else -> DeviceLifecycle.Idle
    }

fun stateAfterPeerConnection(connected: Boolean): StreamingState =
    if (connected) StreamingState.Connected else StreamingState.Reconnecting

fun canSwitchCameraSource(
    selectedCameraId: String?,
    requestedCameraId: String,
    sourceLifecycle: CameraSourceLifecycle,
    privacyMode: Boolean,
): Boolean =
    !privacyMode &&
        sourceLifecycle != CameraSourceLifecycle.Switching &&
        requestedCameraId != selectedCameraId

internal fun shouldShowLocalPreview(privacyMode: Boolean, previewAvailable: Boolean): Boolean =
    !privacyMode && previewAvailable
