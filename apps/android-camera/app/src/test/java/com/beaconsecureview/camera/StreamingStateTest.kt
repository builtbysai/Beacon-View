package com.beaconsecureview.camera

import android.content.pm.ServiceInfo
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class StreamingStateTest {
    @Test
    fun cameraCaptureRunsOnlyForAPairedPhoneThatMayCaptureAndNotify() {
        assertTrue(shouldRunCameraCapture(paired = true, cameraAllowed = true, notificationsAllowed = true))
        assertFalse(shouldRunCameraCapture(paired = false, cameraAllowed = true, notificationsAllowed = true))
        assertFalse(shouldRunCameraCapture(paired = true, cameraAllowed = false, notificationsAllowed = true))
        assertFalse(shouldRunCameraCapture(paired = true, cameraAllowed = true, notificationsAllowed = false))
    }

    @Test
    fun onlyAnEmptyInventorySupportsReportingNoCamera() {
        assertEquals(CameraStartIssue.NoCamera, cameraInventoryIssue(0))
        assertEquals(CameraStartIssue.Capture, cameraInventoryIssue(null))
        assertEquals(null, cameraInventoryIssue(1))
    }

    @Test
    fun startupFailureOverridesOnlineUntilRecoveryButNeverOverridesPrivacyOrPermissionGuidance() {
        val idle = CameraRuntimeState(device = DeviceLifecycle.Idle)
        assertEquals(null, idle.visibleStartIssue(null))
        val starting = idle.copy(sourceLifecycle = CameraSourceLifecycle.Switching)
        assertEquals("STARTING", cameraRuntimeLabel(starting))
        val failed = idle.copy(startIssue = CameraStartIssue.Capture)
        assertEquals("UNAVAILABLE", cameraRuntimeLabel(failed))
        assertEquals(CameraStartIssue.Capture, failed.visibleStartIssue(null))
        assertEquals(null, failed.visibleStartIssue(CameraPermissionPrompt.Camera))
        assertEquals(null, failed.copy(privacyMode = true, selectedCameraId = "rear").visibleStartIssue(null))
        assertEquals(null, failed.copy(cameraEnabled = true, startIssue = null).visibleStartIssue(null))
    }

    @Test
    fun readinessAndEcoStatusDistinguishCoolingErrorsAndNormalIdle() {
        val idle = CameraRuntimeState(device = DeviceLifecycle.Idle)
        assertEquals("ONLINE", cameraRuntimeLabel(idle))
        assertEquals("Cooling: paused", cameraRuntimeLabel(idle.copy(energyLabel = SensorProfile.Stopped.label)))
        assertEquals("Heat limited", cameraRuntimeLabel(idle.copy(energyLabel = SensorProfile.Limited.label)))
        assertEquals(
            "UNAVAILABLE",
            cameraRuntimeLabel(idle.copy(sourceLifecycle = CameraSourceLifecycle.Disabled, startIssue = CameraStartIssue.NoSources)),
        )
        assertEquals("CONNECTING", cameraRuntimeLabel(idle.copy(startIssue = CameraStartIssue.Registration)))
        assertEquals("PRIVACY ON", cameraRuntimeLabel(idle.copy(privacyMode = true, energyLabel = SensorProfile.Stopped.label)))
    }

    @Test
    fun cameraPermissionGuidancePrioritizesCaptureBlockers() {
        assertEquals(
            CameraPermissionPrompt.Camera,
            cameraPermissionPrompt(
                cameraAllowed = false,
                notificationsAllowed = false,
            ),
        )
        assertEquals(
            CameraPermissionPrompt.Notification,
            cameraPermissionPrompt(
                cameraAllowed = true,
                notificationsAllowed = false,
            ),
        )
        // Video-only setup can proceed without a microphone decision.
        assertEquals(
            null,
            cameraPermissionPrompt(
                cameraAllowed = true,
                notificationsAllowed = true,
            ),
        )
    }

    @Test
    fun connectedPeerIsStreaming() {
        assertEquals(StreamingState.Connected, stateAfterPeerConnection(connected = true))
    }

    @Test
    fun disconnectedPeerIsNotStreaming() {
        assertEquals(StreamingState.Reconnecting, stateAfterPeerConnection(connected = false))
    }

    @Test
    fun cameraLifecycleIsIndependentFromViewerLifecycle() {
        assertEquals(
            DeviceLifecycle.Idle,
            deviceStateFor(signalingOnline = true, activeViewers = 0, enabled = true),
        )
        assertEquals(
            DeviceLifecycle.Streaming,
            deviceStateFor(signalingOnline = true, activeViewers = 3, enabled = true),
        )
        assertEquals(
            DeviceLifecycle.Idle,
            deviceStateFor(signalingOnline = true, activeViewers = 0, enabled = true),
        )
    }

    @Test
    fun networkLossDoesNotRequirePairingAgain() {
        assertEquals(
            DeviceLifecycle.Offline,
            deviceStateFor(signalingOnline = false, activeViewers = 0, enabled = true),
        )
        assertEquals(
            DeviceLifecycle.Idle,
            deviceStateFor(signalingOnline = true, activeViewers = 0, enabled = true),
        )
    }

    @Test
    fun disabledDeviceHasAnExplicitLifecycle() {
        assertEquals(
            DeviceLifecycle.Disabled,
            deviceStateFor(signalingOnline = true, activeViewers = 2, enabled = false),
        )
    }

    @Test
    fun sourceSwitchingIsDistinctFromFailure() {
        val runtime = CameraRuntimeState(sourceLifecycle = CameraSourceLifecycle.Switching)
        assertEquals(CameraSourceLifecycle.Switching, runtime.sourceLifecycle)
    }

    @Test
    fun microphoneDenialKeepsVideoAvailableWithoutAudioCapture() {
        assertEquals(false, shouldCaptureAudio(microphonePermissionGranted = false))
        assertEquals(true, shouldCaptureAudio(microphonePermissionGranted = true))
    }

    @Test
    fun privacyKeepsAValidCameraForegroundServiceWithoutClaimingMicrophone() {
        assertEquals(
            ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA,
            foregroundServiceType(captureActive = false, microphoneEnabled = true),
        )
        assertEquals(
            ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA or
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE,
            foregroundServiceType(captureActive = true, microphoneEnabled = true),
        )
    }

    @Test
    fun localPreviewAttachesWhileCaptureStartsButNeverDuringPrivacy() {
        assertEquals(true, shouldShowLocalPreview(privacyMode = false, previewAvailable = true))
        assertEquals(false, shouldShowLocalPreview(privacyMode = true, previewAvailable = true))
        assertEquals(false, shouldShowLocalPreview(privacyMode = false, previewAvailable = false))
    }

    @Test
    fun cameraRuntimeLabelPrioritizesPrivacyRecordingAndActiveViewing() {
        assertEquals(
            "CAMERA OFF",
            cameraRuntimeLabel(
                CameraRuntimeState(device = DeviceLifecycle.Online, sourceLifecycle = CameraSourceLifecycle.Disabled),
            ),
        )
        assertEquals(
            "PRIVACY ON",
            cameraRuntimeLabel(
                CameraRuntimeState(
                    device = DeviceLifecycle.Streaming,
                    activeViewers = 2,
                    privacyMode = true,
                ),
            ),
        )
        assertEquals(
            "RECORDING",
            cameraRuntimeLabel(
                CameraRuntimeState(
                    device = DeviceLifecycle.Streaming,
                    activeViewers = 1,
                    recordingActive = true,
                ),
            ),
        )
        assertEquals(
            "LIVE",
            cameraRuntimeLabel(
                CameraRuntimeState(device = DeviceLifecycle.Streaming, activeViewers = 2),
            ),
        )
        assertEquals(
            "ONLINE",
            cameraRuntimeLabel(CameraRuntimeState(device = DeviceLifecycle.Idle)),
        )
        assertEquals(
            "RECONNECTING",
            cameraRuntimeLabel(CameraRuntimeState(device = DeviceLifecycle.Reconnecting)),
        )
    }

    @Test
    fun sourceSwitchRejectsDuplicatesAndConcurrentTransitions() {
        assertEquals(
            true,
            canSwitchCameraSource("rear", "front", CameraSourceLifecycle.Available, privacyMode = false),
        )
        assertEquals(
            false,
            canSwitchCameraSource("rear", "rear", CameraSourceLifecycle.Available, privacyMode = false),
        )
        assertEquals(
            false,
            canSwitchCameraSource("rear", "front", CameraSourceLifecycle.Switching, privacyMode = false),
        )
        assertEquals(
            false,
            canSwitchCameraSource("rear", "front", CameraSourceLifecycle.Disabled, privacyMode = true),
        )
    }

}
