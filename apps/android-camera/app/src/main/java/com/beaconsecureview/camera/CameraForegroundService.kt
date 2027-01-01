package com.beaconsecureview.camera

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.os.BatteryManager
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.content.pm.PackageManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.os.Build
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.camera.view.PreviewView
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleService
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.webrtc.IceCandidate
import java.io.File
import java.util.concurrent.atomic.AtomicInteger

object CameraRuntime {
    private val mutableState = MutableStateFlow(CameraRuntimeState())
    val state = mutableState.asStateFlow()

    @Volatile
    var previewView: PreviewView? = null

    fun update(transform: (CameraRuntimeState) -> CameraRuntimeState) {
        mutableState.value = transform(mutableState.value)
    }
}

class CameraForegroundService : LifecycleService(), CameraSignalingListener {
    private val sessions = mutableMapOf<String, WebRtcCameraSession>()
    private val activeClipUploads = AtomicInteger(0)
    private lateinit var api: BeaconApi
    @Volatile
    private lateinit var credential: String
    @Volatile private var media: CameraMediaSource? = null
    private var signaling: CameraSignalingClient? = null
    private var signalingOnline = false
    private val ecoPolicy = EcoCapturePolicy()
    private val ecoPreference by lazy { EcoPreference(applicationContext) }
    @Volatile private var foregroundAuthorized = false
    private var coolingPaused = false
    private var ecoMonitor: kotlinx.coroutines.Job? = null
    private var lastEcoProfile = SensorProfile.Standard
    private var captureFailed = false

    private fun captureProfile(viewers: Int = sessions.size): SensorProfile {
        val thermal = ThermalStatus.current(getSystemService(Context.POWER_SERVICE) as? PowerManager)
        return ecoPolicy.decide(
            android.os.SystemClock.elapsedRealtime(),
            ecoPreference.enabled,
            viewers,
            CameraRuntime.state.value.recordingActive,
            thermal,
            captureAllowed(foregroundAuthorized, privacyGate.privacyEnabled, hasCameraPermission()),
        )
    }

    private fun updateCaptureDemand(viewers: Int = sessions.size) {
        if (authorizationRecovery || terminating) return
        if (privacyGate.privacyEnabled || !::credential.isInitialized || selectedCamera == null) return
        val next = captureProfile(viewers)
        if (next == SensorProfile.Stopped) {
            if (!coolingPaused) {
                coolingPaused = true
                invalidateCapture()
                val old = media
                media = null
                sessions.keys.toList().forEach(::closeViewer)
                old?.close()
                CameraRuntime.update { it.copy(cameraEnabled = false, energyLabel = next.label, diagnostic = "Capture paused: check heat and permissions") }
                showForegroundStatus(captureActive = false)
            }
            return
        }
        if (coolingPaused) {
            coolingPaused = false
            startLocalPreview()
            showForegroundStatus(captureActive = media != null)
        }
        if (next == lastEcoProfile || CameraRuntime.state.value.recordingActive) return
        if (media?.adjustProfile(next) == true) {
            lastEcoProfile = next
            CameraRuntime.update { it.copy(energyLabel = next.takeUnless { profile -> profile == SensorProfile.Standard }?.label.orEmpty()) }
        }
    }

    private var initializing = false
    private var runtimeJob: Job? = null
    private var authorizationRecovery = false
    private var terminating = false
    private var cameras: List<RegisteredCameraSource> = emptyList()
    private var selectedCamera: RegisteredCameraSource? = null
    private val clipOwner = ClipOwner()
    @Volatile private var captureGeneration = 0

    private fun invalidateCapture() {
        captureGeneration++
        clipOwner.cancel()
        CameraRuntime.update { it.copy(recordingActive = false) }
    }

    private fun captureCurrent(generation: Int): Boolean =
        generation == captureGeneration && foregroundAuthorized && !CameraRuntime.state.value.privacyMode &&
            !privacyGate.privacyEnabled && hasCameraPermission()

    private lateinit var privacyGate: PrivacyGate
    private var startupBlockedByMissingCameraPermission = false
    @Volatile
    private var motionSettings = emptyMap<String, MotionSettings>()

    override fun onCreate() {
        super.onCreate()
        // Clips this camera recorded are plaintext until encrypted. They use their own prefix so playback
        // cleanup cannot delete one being uploaded (V44), and any a crash left behind are removed here.
        deleteStaleCacheFiles(cacheDir, "beacon-rec-", olderThanMs = 10 * 60_000L)
        if (!hasCameraPermission()) {
            startupBlockedByMissingCameraPermission = true
            CameraRuntime.update {
                it.copy(
                    cameraEnabled = false,
                    sourceLifecycle = CameraSourceLifecycle.Disabled,
                    diagnostic = "Camera permission is required",
                )
            }
            // Android may restart this START_STICKY service immediately after the user
            // revokes camera permission. Declaring a camera foreground-service type in
            // that state throws SecurityException before the Activity can request access.
            stopSelf()
            return
        }
        privacyGate = PrivacyGate(
            getSharedPreferences(PREFERENCES, MODE_PRIVATE).getBoolean(PENDING_PRIVACY_PAUSE, false),
        )
        CameraRuntime.update {
            it.copy(privacyMode = privacyGate.privacyEnabled, privacySyncPending = privacyGate.pendingPause)
        }
        try {
            createNotificationChannel()
            showForegroundStatus(captureActive = false)
            foregroundAuthorized = true
        } catch (_: RuntimeException) {
            terminating = true
            foregroundAuthorized = false
            CameraRuntime.update { it.copy(cameraEnabled = false, startIssue = CameraStartIssue.Service) }
            stopSelf()
            return
        }
        CameraRuntime.previewView = createPreviewView()
        val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
        CameraRuntime.update {
            it.copy(
                batteryOptimizationRestricted =
                    !powerManager.isIgnoringBatteryOptimizations(packageName),
            )
        }
    }

    private fun showForegroundStatus(
        captureActive: Boolean,
        recordingActive: Boolean = CameraRuntime.state.value.recordingActive,
    ) {
        val pendingIntent =
            PendingIntent.getActivity(
                this,
                0,
                Intent(this, MainActivity::class.java),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
        val microphoneEnabled = captureActive && hasMicrophonePermission()
        val runtime = CameraRuntime.state.value
        val pauseIntent =
            PendingIntent.getService(
                this,
                1,
                Intent(this, CameraForegroundService::class.java)
                    .setAction(ACTION_SET_PRIVACY)
                    .putExtra(EXTRA_PRIVACY_ENABLED, true),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
        val notification =
            NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.presence_video_online)
                .setContentTitle(
                    if (!captureActive) {
                        when {
                            runtime.privacyMode -> "Beacon privacy is on"
                            runtime.startIssue != null -> "Camera unavailable"
                            coolingPaused -> "Beacon camera paused"
                            else -> "Starting Beacon camera"
                        }
                    } else if (!runtime.cameraEnabled && !recordingActive) {
                        if (microphoneEnabled) "Starting camera with microphone" else "Starting Beacon camera"
                    } else if (recordingActive) {
                        "Beacon is recording a clip"
                    } else if (microphoneEnabled) {
                        "Beacon camera and microphone are active"
                    } else {
                        "Beacon camera is active"
                    },
                )
                .setContentText(
                    if (!captureActive) {
                        "Camera and microphone are off"
                    } else if (!runtime.cameraEnabled && !recordingActive) {
                        "Tap to check camera status."
                    } else if (recordingActive) {
                        "Recording is visible and stops automatically"
                    } else {
                        "Visible and ready for authorized live viewers"
                    },
                )
                .setContentIntent(pendingIntent)
                .apply {
                    if (captureActive) {
                        addAction(
                            android.R.drawable.ic_media_pause,
                            "Pause camera",
                            pauseIntent,
                        )
                    }
                }
                .setOngoing(true)
                .setSilent(true)
                .build()
        ServiceCompat.startForeground(
            this,
            NOTIFICATION_ID,
            notification,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                foregroundServiceType(captureActive, microphoneEnabled)
            } else {
                0
            },
        )
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        super.onStartCommand(intent, flags, startId)
        if (startupBlockedByMissingCameraPermission || terminating) return START_NOT_STICKY
        if (intent?.action == ACTION_SELECT_CAMERA) {
            selectCamera(intent.getStringExtra(EXTRA_CAMERA_ID))
            return START_STICKY
        }
        if (intent?.action == ACTION_SET_PRIVACY) {
            setLocalPrivacy(intent.getBooleanExtra(EXTRA_PRIVACY_ENABLED, true))
            return START_STICKY
        }
        val storedCredential = CredentialStore(this).read()
        if (storedCredential == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (intent?.action == ACTION_START_CAMERA) captureFailed = false
        if (::credential.isInitialized && signaling != null) {
            if (!CameraRuntime.state.value.privacyMode && media == null) startLocalPreview()
            return START_STICKY
        }
        if (initializing || runtimeJob?.isCompleted == false) {
            return START_STICKY
        }
        credential = storedCredential
        api = BeaconApi(BuildConfig.BEACON_API_URL)
        CameraRuntime.update {
            it.copy(
                cameraEnabled = false,
                device = DeviceLifecycle.Offline,
                sourceLifecycle = CameraSourceLifecycle.Registered,
                startIssue = null,
                diagnostic = "Connecting to Beacon",
                pairingRequired = false,
            )
        }
        initializing = true
        authorizationRecovery = true
        runtimeJob = lifecycleScope.launch {
            val original = credential
            val rotation = withContext(Dispatchers.IO) { attemptCredentialRotation(original) }
            val store = CredentialStore(this@CameraForegroundService)
            val active = when (rotation) {
                is RotationResult.Changed -> rotation.credential
                else -> original
            }
            // Local disconnect/re-pair can run while HTTP is in flight. Never
            // publish or use a credential that is no longer durably installed.
            if (store.read() != active) {
                initializing = false
                stopCamera()
                return@launch
            }
            credential = active
            val privacyVersion = privacyGate.version
            val inventory = withContext(Dispatchers.IO) { runCatching { enumerateCameraSources() } }
            if (store.read() != active) {
                initializing = false
                stopCamera()
                return@launch
            }
            val sources = inventory.getOrNull()
            if (sources.isNullOrEmpty()) {
                val issue = cameraInventoryIssue(sources?.size)
                initializing = false
                CameraRuntime.update {
                    it.copy(
                        startIssue = issue,
                        cameraEnabled = false,
                        cameras = emptyList(),
                        selectedCameraId = null,
                        sourceLifecycle = CameraSourceLifecycle.Unavailable,
                    )
                }
                showForegroundStatus(captureActive = false)
                return@launch
            }
            val synchronization =
                withContext(Dispatchers.IO) {
                    runCatching { api.syncCameras(credential, sources) }
                }
            // Recheck after the network wait too, before opening the camera.
            if (store.read() != active) {
                initializing = false
                stopCamera()
                return@launch
            }
            val authorization = when {
                synchronization.isSuccess -> StartupAuthorization.Accepted
                synchronization.exceptionOrNull() is AuthorizationLostException -> StartupAuthorization.Denied
                else -> StartupAuthorization.Unavailable
            }
            if (recoveryGate.decide(authorization, store.hasPendingRotation(), rotation) == RecoveryDecision.Retire) {
                initializing = false
                retirePairing(active)
                return@launch
            }
            val synchronized = synchronization.getOrNull()
            if (synchronized == null) {
                initializing = false
                CameraRuntime.update {
                    it.copy(
                        device = DeviceLifecycle.Offline,
                        startIssue = CameraStartIssue.Registration,
                        diagnostic = "Backend unavailable; retrying camera registration",
                    )
                }
                showForegroundStatus(captureActive = false)
                scheduleRuntimeRetry(if (store.hasPendingRotation()) 30_000 else 2_000)
                return@launch
            }
            authorizationRecovery = false
            lastRotationCheck = SystemClock.elapsedRealtime()
            cameras =
                synchronized.cameras.map {
                    RegisteredCameraSource(it.id, it.sourceKey, it.name, it.facing)
                }
            if (cameras.isEmpty()) {
                initializing = false
                selectedCamera = null
                CameraRuntime.update {
                    it.copy(
                        cameraEnabled = false,
                        cameras = emptyList(),
                        selectedCameraId = null,
                        sourceLifecycle = CameraSourceLifecycle.Disabled,
                        startIssue = CameraStartIssue.NoSources,
                        diagnostic = "No camera sources are shared",
                    )
                }
                showForegroundStatus(captureActive = false)
                return@launch
            }
            val preferred =
                getSharedPreferences(PREFERENCES, MODE_PRIVATE)
                    .getString(SELECTED_CAMERA_ID, null)
            selectedCamera =
                cameras.find { it.id == preferred }
                    ?: cameras.find { it.facing == "rear" }
                    ?: cameras.first()
            privacyGate.receiveSnapshot(synchronized.privacyMode, privacyVersion)
            CameraRuntime.update {
                it.copy(
                    cameras = cameras,
                    selectedCameraId = selectedCamera?.id,
                    sourceLifecycle =
                        if (privacyGate.privacyEnabled) {
                            CameraSourceLifecycle.Disabled
                        } else {
                            CameraSourceLifecycle.Available
                        },
                    privacyMode = privacyGate.privacyEnabled,
                    privacySyncPending = privacyGate.pendingPause,
                )
            }
            applyPrivacyState()
            if (terminating) return@launch
            startSignaling()
            ecoMonitor?.cancel()
            ecoMonitor = lifecycleScope.launch {
                while (true) {
                    delay(2_000)
                    if (!privacyGate.privacyEnabled && (media != null || coolingPaused)) updateCaptureDemand()
                }
            }
            initializing = false
            while (true) {
                if (privacyGate.pendingPause && !privacyGate.requestInFlight) setLocalPrivacy(true)
                val accepted =
                    withContext(Dispatchers.IO) {
                        runCatching {
                            api.heartbeat(
                                credential,
                                batteryPercent(),
                                batteryCharging(),
                                ThermalStatus.current(getSystemService(Context.POWER_SERVICE) as? android.os.PowerManager),
                            )
                        }.getOrNull()
                    }
                when (accepted) {
                    true -> {
                        val settings = withContext(Dispatchers.IO) {
                            runCatching { api.motionSettings(credential) }
                        }
                        if (settings.exceptionOrNull() is AuthorizationLostException) {
                            requirePairing()
                            break
                        }
                        settings.onSuccess { motionSettings = it }
                            .onFailure { Log.w(LOG_TAG, "event=motion_settings_sync_failed") }
                    }
                    false -> {
                        requirePairing()
                        break
                    }
                    null -> {
                        signaling?.requestReconnect()
                        CameraRuntime.update {
                            it.copy(
                                device = DeviceLifecycle.Offline,
                                diagnostic = "Network unavailable; reconnecting",
                            )
                        }
                    }
                }
                // A camera that never restarts still swaps its credential about monthly. Wait for a moment with
                // no live viewers, because the signaling connection is rebuilt with the new credential (V22).
                val pendingRotation = CredentialStore(this@CameraForegroundService).hasPendingRotation()
                val elapsed = SystemClock.elapsedRealtime() - lastRotationCheck
                val checkDue = elapsed >= if (pendingRotation) 30_000L else ROTATION_CHECK_INTERVAL_MS
                if (checkDue && sessions.isEmpty() &&
                    !CameraRuntime.state.value.recordingActive && activeClipUploads.get() == 0 &&
                    !privacyGate.requestInFlight
                ) {
                    // Re-enter the single initialization path. Do not commit a
                    // replacement while a new viewer can join the old socket.
                    restartForAuthorization()
                    return@launch
                }
                delay(30_000)
            }
        }
        return START_STICKY
    }

    private var lastRotationCheck = SystemClock.elapsedRealtime()

    private fun attemptCredentialRotation(current: String): RotationResult {
        val store = CredentialStore(this)
        val transport = object : RotationTransport {
            override fun prepare(current: String, candidate: String) = api.prepareRotation(current, candidate)
            override fun commit(candidate: String) = api.commitRotation(candidate)
        }
        return CredentialRotationCoordinator(store, transport) {
            val bytes = ByteArray(32).also(java.security.SecureRandom()::nextBytes)
            android.util.Base64.encodeToString(
                bytes,
                android.util.Base64.URL_SAFE or android.util.Base64.NO_PADDING or android.util.Base64.NO_WRAP,
            )
        }.rotate(current)
    }

    private fun batteryPercent(): Int? =
        (getSystemService(Context.BATTERY_SERVICE) as BatteryManager)
            .getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
            .takeIf { it in 0..100 }

    private fun batteryCharging(): Boolean? {
        val intent = registerReceiver(
            null,
            android.content.IntentFilter(Intent.ACTION_BATTERY_CHANGED),
        ) ?: return null
        return intent.getIntExtra(BatteryManager.EXTRA_STATUS, -1) in
            listOf(BatteryManager.BATTERY_STATUS_CHARGING, BatteryManager.BATTERY_STATUS_FULL)
    }

    override fun onViewerReady(
        connectionId: String,
        iceServers: List<SignalingIceServer>,
        relayOnly: Boolean,
        canListen: Boolean,
    ) {
        if (authorizationRecovery || terminating || CameraRuntime.state.value.startIssue != null) return
        if (privacyGate.privacyEnabled || !hasCameraPermission()) return
        val firstViewer = sessions.isEmpty()
        sessions.remove(connectionId)?.close()
        updateCaptureDemand(sessions.size + 1)
        if (coolingPaused || privacyGate.privacyEnabled) return
        val sharedMedia = media ?: startLocalPreview() ?: return
        lateinit var session: WebRtcCameraSession
        session = WebRtcCameraSession(
                sharedMedia,
                iceServers,
                relayOnly,
                connectionId,
                requireNotNull(signaling),
                canListen,
            ) { state ->
                lifecycleScope.launch {
                    if (sessions[connectionId] !== session) return@launch
                    if (state == StreamingState.Failed) closeViewer(connectionId)
                    updateRuntime(state.name)
                }
            }
        sessions[connectionId] = session
        session.start()
        Log.i(LOG_TAG, "event=viewer_joined connectionId=$connectionId")
        if (firstViewer) Log.i(LOG_TAG, "event=capture_started")
        updateRuntime("Viewer connecting")
    }

    override fun onAnswer(connectionId: String, sdp: String) {
        sessions[connectionId]?.setAnswer(sdp)
    }

    override fun onIceRestart(connectionId: String, iceServers: List<SignalingIceServer>) {
        sessions[connectionId]?.restartIce(iceServers)
    }

    override fun onIce(connectionId: String, candidate: IceCandidate) {
        sessions[connectionId]?.addIce(candidate)
    }

    override fun onPeerLeft(connectionId: String) {
        closeViewer(connectionId)
    }

    override fun onSignalingState(state: StreamingState) {
        signalingOnline = state == StreamingState.Ready || state == StreamingState.Connected
        if (
            state == StreamingState.Failed ||
                state == StreamingState.Offline ||
                state == StreamingState.Reconnecting
        ) {
            sessions.keys.toList().forEach(::closeViewer)
        }
        updateRuntime(state.name)
    }

    override fun onRetryAttempt(attempt: Int) {
        CameraRuntime.update { it.copy(retryAttempt = attempt) }
    }

    override fun onSourceSwitch(cameraId: String) {
        selectCamera(cameraId)
    }

    override fun onSourcesChanged() {
        restart(this)
    }

    override fun onPrivacyMode(enabled: Boolean) {
        privacyGate.receiveRemote(enabled)
        applyPrivacyState()
    }

    @android.annotation.SuppressLint("ApplySharedPref")
    private fun applyPrivacyState() {
        val enabled = privacyGate.privacyEnabled
        val recovering = authorizationRecovery || terminating
        if (enabled) {
            ecoPolicy.decide(0, false, 0, false, null, false)
            CameraRuntime.update { it.copy(energyLabel = "") }
        }
        val changed = enabled != CameraRuntime.state.value.privacyMode
        if (enabled || changed) {
            sessions.keys.toList().forEach(::closeViewer)
            invalidateCapture()
            media?.close()
            media = null
        }
        // Persist after capture stops, before returning from the local action.
        val preferences = getSharedPreferences(PREFERENCES, MODE_PRIVATE)
        if (
            preferences.getBoolean(PENDING_PRIVACY_PAUSE, false) != privacyGate.pendingPause &&
                !preferences.edit().putBoolean(PENDING_PRIVACY_PAUSE, privacyGate.pendingPause).commit()
        ) {
            Log.w(LOG_TAG, "event=privacy_intent_persistence_failed")
        }
        CameraRuntime.update {
            it.copy(
                activeViewers = sessions.size,
                cameraEnabled = !recovering && !enabled && it.cameraEnabled && media != null,
                device = when {
                    enabled -> DeviceLifecycle.Disabled
                    recovering -> DeviceLifecycle.Offline
                    else -> DeviceLifecycle.Idle
                },
                diagnostic =
                    when {
                        privacyGate.pendingPause -> "Camera and microphone are off; waiting to sync privacy"
                        enabled -> "Privacy mode is on"
                        recovering -> "Checking this device's connection"
                        else -> "Ready for viewers"
                    },
                privacyMode = enabled,
                privacyChangePending = privacyGate.requestInFlight,
                privacySyncPending = privacyGate.pendingPause,
            )
        }
        if (changed && !enabled) captureFailed = false
        if (!enabled && !recovering && media == null) startLocalPreview()
        if (!terminating) showForegroundStatus(captureActive = !enabled && !recovering && !coolingPaused && media != null)
    }

    override fun onTalkState(connectionId: String, active: Boolean) {
        sessions[connectionId]?.setTalkEnabled(active)
    }

    override fun onRecordingRequested(recordingId: String) {
        startRequestedRecording(captureGeneration, recordingId, MANUAL_CLIP_MAX_DURATION_MS)
    }

    override fun onAuthorizationLost() {
        if (authorizationRecovery || terminating) return
        requirePairing()
    }

    override fun onDestroy() {
        terminating = true
        runtimeJob?.cancel()
        foregroundAuthorized = false
        signaling?.disconnect(sessions.keys)
        signaling = null
        sessions.values.forEach(WebRtcCameraSession::close)
        sessions.clear()
        invalidateCapture()
        media?.close()
        media = null
        CameraRuntime.previewView = null
        CameraRuntime.update { previous ->
            if (previous.pairingRequired) {
                CameraRuntimeState(
                    device = DeviceLifecycle.AuthenticationRequired,
                    diagnostic = "Pair this device to continue",
                    pairingRequired = true,
                )
            } else {
                CameraRuntimeState(startIssue = previous.startIssue?.takeIf { it == CameraStartIssue.Service })
            }
        }
        super.onDestroy()
    }

    private fun closeViewer(connectionId: String) {
        val removed = sessions.remove(connectionId)
        removed?.close()
        if (removed != null) {
            Log.i(LOG_TAG, "event=viewer_left connectionId=$connectionId")
            if (sessions.isEmpty()) Log.i(LOG_TAG, "event=capture_stopped")
        }
        if (!coolingPaused) updateCaptureDemand()
        updateRuntime("Viewer disconnected")
    }

    private fun updateRuntime(reason: String) {
        if (authorizationRecovery || terminating) return
        CameraRuntime.update {
            it.copy(
                activeViewers = sessions.size,
                device = deviceStateFor(signalingOnline, sessions.size, enabled = !privacyGate.privacyEnabled),
                diagnostic = if (privacyGate.privacyEnabled || captureFailed) it.diagnostic else reason,
            )
        }
    }

    private val recoveryGate = CredentialRecoveryGate()

    private fun requirePairing() {
        // A runtime rejection is a reason to recheck both credentials, not
        // permission to erase the encrypted journal. Startup verifies current
        // and, where necessary, candidate before retiring the pairing.
        if (!authorizationRecovery && !terminating) restartForAuthorization()
    }

    private fun retirePairing(expected: String) {
        // The repository compare protects a new pairing installed during sync.
        val store = CredentialStore(this)
        if (!store.clearIfCurrent(expected)) {
            stopCamera()
            return
        }
        CameraRuntime.update {
            it.copy(
                cameraEnabled = false,
                device = DeviceLifecycle.AuthenticationRequired,
                diagnostic = "Pair this device to continue",
                pairingRequired = true,
            )
        }
        stopCamera()
    }

    private fun restartForAuthorization() {
        if (terminating) return
        authorizationRecovery = true
        signaling?.disconnect(sessions.keys)
        signaling = null
        signalingOnline = false
        invalidateCapture()
        sessions.values.forEach(WebRtcCameraSession::close)
        sessions.clear()
        media?.close()
        media = null
        selectedCamera = null
        motionSettings = emptyMap()
        CameraRuntime.update {
            it.copy(
                cameraEnabled = false,
                recordingActive = false,
                activeViewers = 0,
                sourceLifecycle = CameraSourceLifecycle.Disabled,
                device = DeviceLifecycle.Offline,
                diagnostic = "Checking this device's connection",
            )
        }
        showForegroundStatus(captureActive = false, recordingActive = false)
        runtimeJob?.cancel()
        initializing = false
        scheduleRuntimeRetry(2_000)
    }

    private fun scheduleRuntimeRetry(waitMs: Long) {
        val previous = runtimeJob
        lifecycleScope.launch {
            delay(waitMs)
            previous?.join()
            startRuntimeAgain()
        }
    }

    private fun stopCamera() {
        terminating = true
        foregroundAuthorized = false
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun enumerateCameraSources(): List<BeaconApi.CameraSource> {
        val manager = getSystemService(Context.CAMERA_SERVICE) as CameraManager
        // Keep the existing fallback for unknown facing only when Android actually lists a camera.
        val ids = manager.cameraIdList
        if (ids.isEmpty()) return emptyList()
        return ids.mapNotNull { cameraId ->
            val characteristics = manager.getCameraCharacteristics(cameraId)
            when (characteristics.get(CameraCharacteristics.LENS_FACING)) {
                CameraCharacteristics.LENS_FACING_FRONT ->
                    BeaconApi.CameraSource("", "android:$cameraId", "Front camera", "front")
                CameraCharacteristics.LENS_FACING_BACK ->
                    BeaconApi.CameraSource("", "android:$cameraId", "Rear camera", "rear")
                CameraCharacteristics.LENS_FACING_EXTERNAL ->
                    BeaconApi.CameraSource("", "android:$cameraId", "External camera", "external")
                else -> null
            }
        }.ifEmpty {
            listOf(BeaconApi.CameraSource("", "android:default", "Camera", "unknown"))
        }
    }

    private fun startSignaling() {
        if (authorizationRecovery || terminating) return
        val camera = selectedCamera ?: return
        signaling =
            CameraSignalingClient(
                this,
                BuildConfig.BEACON_API_URL,
                camera.id,
                credential,
                this,
            ).also { it.connect() }
    }

    private fun startLocalPreview(): CameraMediaSource? {
        if (authorizationRecovery || terminating || privacyGate.privacyEnabled || captureFailed) return null
        media?.let { return it }
        val activeCamera = selectedCamera ?: return null
        val initialProfile = captureProfile()
        if (initialProfile == SensorProfile.Stopped) {
            coolingPaused = true
            CameraRuntime.update { it.copy(cameraEnabled = false, energyLabel = initialProfile.label) }
            showForegroundStatus(captureActive = false)
            return null
        }
        lastEcoProfile = initialProfile
        val preview = CameraRuntime.previewView ?: createPreviewView().also {
            CameraRuntime.previewView = it
        }
        CameraRuntime.update { state ->
            state.copy(
                cameraEnabled = false,
                sourceLifecycle = CameraSourceLifecycle.Switching,
                startIssue = null,
                energyLabel = "",
                diagnostic = "Starting camera",
            )
        }
        val generation = ++captureGeneration
        // Promote before constructing any video or audio tracks.
        try {
            showForegroundStatus(captureActive = true)
        } catch (_: RuntimeException) {
            CameraRuntime.update {
                it.copy(cameraEnabled = false, startIssue = CameraStartIssue.Service, sourceLifecycle = CameraSourceLifecycle.Error)
            }
            stopCamera()
            return null
        }
        val created = try {
            CameraMediaSource(
                this,
                this,
                preview,
                activeCamera.facing,
                shouldCaptureAudio(hasMicrophonePermission()),
                { revision, available -> reportClipCapability(generation, revision, available) },
                { started -> lifecycleScope.launch { handleCaptureStart(generation, started) } },
                { confidence, categories -> reportMotion(generation, activeCamera.id, confidence, categories) },
                { motionSettings[activeCamera.id] ?: MotionSettings(enabled = false) },
                initialProfile,
            )
        } catch (_: RuntimeException) {
            handleCaptureStart(generation, false)
            return null
        }
        media = created
        lifecycleScope.launch {
            // Allow an initial idle bind, one stalled-analysis window and Standard startup.
            delay(if (initialProfile == SensorProfile.Armed) 10_000L else 5_000L)
            if (generation == captureGeneration && !CameraRuntime.state.value.cameraEnabled) {
                handleCaptureStart(generation, false)
            }
        }
        return created
    }

    private fun createPreviewView(): PreviewView =
        PreviewView(applicationContext).apply {
            // Camera Mode is scrollable on compact displays. TextureView-backed preview rendering
            // respects Compose clipping and translation; the default SurfaceView can paint over
            // status and privacy controls when the column moves.
            implementationMode = PreviewView.ImplementationMode.COMPATIBLE
        }

    private fun reportMotion(generation: Int, cameraId: String, confidence: Float, categories: List<String>) {
        if (!captureCurrent(generation)) return
        lifecycleScope.launch(Dispatchers.Main.immediate) {
            if (!captureCurrent(generation) || !ecoPreference.enabled) return@launch
            ecoPolicy.event(android.os.SystemClock.elapsedRealtime())
            updateCaptureDemand()
        }
        lifecycleScope.launch(Dispatchers.IO) {
            val recordingId =
                runCatching {
                    if (!captureCurrent(generation)) return@launch
                    val labels = categories.takeIf {
                        it.isNotEmpty() && EventLabelConsent(this@CameraForegroundService).enabled &&
                            motionSettings[cameraId]?.ignoredZones?.isEmpty() == true
                    }.orEmpty()
                    if (!captureCurrent(generation)) return@launch
                    api.reportMotion(credential, cameraId, confidence, labels)
                }
                    .onFailure { error ->
                        if (error is AuthorizationLostException) {
                            withContext(Dispatchers.Main) { if (generation == captureGeneration) requirePairing() }
                        } else {
                            Log.w(LOG_TAG, "event=motion_report_failed")
                        }
                    }
                    .getOrNull()
            if (recordingId != null) {
                withContext(Dispatchers.Main) {
                    startRequestedRecording(generation, recordingId, MOTION_CLIP_MAX_DURATION_MS)
                }
            }
        }
    }

    /** Best-effort clip capture that reports terminal failures without
     * interrupting the live stream this service may already be sending. */
    private fun startRequestedRecording(
        generation: Int,
        recordingId: String,
        maxDurationMs: Long,
    ) {
        if (authorizationRecovery || terminating || !captureCurrent(generation)) {
            reportRecordingFailure(recordingId, "abandoned")
            return
        }
        if (ecoPreference.enabled) ecoPolicy.event(android.os.SystemClock.elapsedRealtime())
        updateCaptureDemand()
        if (media != null && !privacyGate.privacyEnabled) {
            if (media?.clipRecordingAvailable == false && lastEcoProfile != SensorProfile.Armed) {
                lifecycleScope.launch {
                    repeat(30) {
                        if (generation != captureGeneration || privacyGate.privacyEnabled || media == null) {
                            reportRecordingFailure(recordingId, "abandoned")
                            return@launch
                        }
                        if (media?.clipRecordingAvailable == true) {
                            startBoundRecording(generation, recordingId, maxDurationMs)
                            return@launch
                        }
                        delay(100)
                    }
                    reportRecordingFailure(recordingId, "capture_failed")
                }
                return
            }
        }
        startBoundRecording(generation, recordingId, maxDurationMs)
    }

    private fun startBoundRecording(generation: Int, recordingId: String, maxDurationMs: Long) {
        updateCaptureDemand()
        if (generation != captureGeneration || privacyGate.privacyEnabled || coolingPaused || !foregroundAuthorized) {
            reportRecordingFailure(recordingId, "abandoned")
            return
        }
        val activeMedia = media
        if (activeMedia == null) {
            reportRecordingFailure(recordingId, "capture_failed")
            return
        }
        val ticket = clipOwner.claim(recordingId, generation)
        if (ticket == null) {
            if (!clipOwner.owns(recordingId)) reportRecordingFailure(recordingId, "capture_failed")
            return
        }
        val outputFile = File(cacheDir, "beacon-rec-$recordingId.mp4")
        CameraRuntime.update {
            it.copy(recordingActive = true, diagnostic = "Recording a short clip")
        }
        showForegroundStatus(captureActive = true, recordingActive = true)
        val started =
            activeMedia.startClipRecording(
                outputFile,
                maxDurationMs,
                shouldCaptureAudio(hasMicrophonePermission()),
            ) { durationMs, success ->
                if (!clipOwner.finish(ticket, captureGeneration)) {
                    if (clipOwner.owns(recordingId)) return@startClipRecording
                    outputFile.delete()
                    reportRecordingFailure(recordingId, "abandoned")
                    return@startClipRecording
                }
                CameraRuntime.update {
                    it.copy(
                        recordingActive = false,
                        diagnostic = if (success) "Encrypting and uploading clip" else "Clip recording failed",
                    )
                }
                updateCaptureDemand()
                showForegroundStatus(captureActive = !privacyGate.privacyEnabled && !coolingPaused, recordingActive = false)
                activeClipUploads.incrementAndGet()
                lifecycleScope.launch(Dispatchers.IO) {
                    try {
                        if (generation != captureGeneration) {
                            outputFile.delete()
                            reportRecordingFailure(recordingId, "abandoned")
                            return@launch
                        }
                        if (success) {
                            uploadRequestedClip(recordingId, outputFile, durationMs)
                        } else {
                            outputFile.delete()
                            Log.w(LOG_TAG, "event=motion_clip_capture_failed")
                            reportRecordingFailure(recordingId, "capture_failed")
                        }
                    } finally {
                        activeClipUploads.decrementAndGet()
                    }
                }
            }
        if (!started && clipOwner.finish(ticket, captureGeneration)) {
            CameraRuntime.update {
                it.copy(recordingActive = false, diagnostic = "Clip recording is unavailable")
            }
            showForegroundStatus(captureActive = !privacyGate.privacyEnabled && !coolingPaused, recordingActive = false)
            outputFile.delete()
            reportRecordingFailure(recordingId, "capture_failed")
        }
    }

    private suspend fun uploadRequestedClip(recordingId: String, file: File, durationMs: Long) {
        val requestCredential = credential
        val encryptedFile = File(cacheDir, "beacon-rec-$recordingId.encrypted")
        runCatching {
            val encrypted = encryptClip(file, encryptedFile)
            file.delete()
            val checksum = sha256Hex(encrypted.file)
            // Each step is retried on its own (V59): the encrypted file stays until the end, and the
            // Drive upload session Beacon opened accepts the same bytes again after a failed PUT.
            val uploadUrl =
                retryTransient {
                    api.beginRecordingUpload(
                        credential,
                        recordingId,
                        encrypted.file.length(),
                        checksum,
                        durationMs.coerceIn(1_000, 600_000),
                        "video/mp4",
                        encrypted.dataKey,
                        encrypted.iv,
                    )
                }
            val providerFileId = retryTransient { uploadClipToDrive(uploadUrl, encrypted.file) }
            retryTransient { api.completeRecording(credential, recordingId, providerFileId) }
            Log.i(LOG_TAG, "event=clip_uploaded")
        }.onFailure { error ->
            Log.w(LOG_TAG, "event=motion_clip_upload_failed")
            runCatching { api.failRecording(credential, recordingId, "upload_failed") }
            if (error is AuthorizationLostException) {
                withContext(Dispatchers.Main) { if (credential == requestCredential) requirePairing() }
            }
        }
        file.delete()
        encryptedFile.delete()
    }

    private fun reportRecordingFailure(recordingId: String, reason: String) {
        val requestCredential = credential
        lifecycleScope.launch(Dispatchers.IO) {
            runCatching { api.failRecording(requestCredential, recordingId, reason) }
                .onFailure { error ->
                    Log.w(LOG_TAG, "event=recording_failure_report_failed")
                    if (error is AuthorizationLostException) {
                        withContext(Dispatchers.Main) { if (credential == requestCredential) requirePairing() }
                    }
                }
        }
    }

    /** Tells the server whether this phone can record clips, so a camera that never can is not silently set up to (V72). */
    private fun reportClipCapability(generation: Int, revision: Long, available: Boolean) {
        lifecycleScope.launch(Dispatchers.IO) {
            val sources = enumerateCameraSources()
            val current = currentClipCapability(
                generation, captureGeneration, revision, media?.bindingRevision ?: return@launch,
                captureCurrent(generation), available,
            ) ?: return@launch
            runCatching { api.syncCameras(credential, sources, current) }
                .onFailure { Log.w(LOG_TAG, "event=clip_capability_report_failed") }
        }
    }

    private fun handleCaptureStart(generation: Int, started: Boolean) {
        if (generation != captureGeneration || terminating || privacyGate.privacyEnabled) return
        if (started) {
            if (!captureCurrent(generation) || coolingPaused) return
            CameraRuntime.update { state ->
                state.copy(
                    cameraEnabled = true,
                    startIssue = null,
                    energyLabel = lastEcoProfile.takeUnless { it == SensorProfile.Standard }?.label.orEmpty(),
                    sourceLifecycle = CameraSourceLifecycle.Available,
                    diagnostic =
                        if (signalingOnline) "Live and ready" else "Camera ready; connecting",
                )
            }
            showForegroundStatus(captureActive = true)
            return
        }
        invalidateCapture()
        captureFailed = true
        val failedMedia = media
        media = null
        sessions.keys.toList().forEach(::closeViewer)
        failedMedia?.close()
        CameraRuntime.update { state ->
            state.copy(
                cameraEnabled = false,
                sourceLifecycle = CameraSourceLifecycle.Error,
                startIssue = CameraStartIssue.Capture,
                diagnostic = "Camera could not start",
                energyLabel = "Camera unavailable",
            )
        }
        showForegroundStatus(captureActive = false)
    }

    private fun selectCamera(cameraId: String?) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            ContextCompat.getMainExecutor(this).execute { selectCamera(cameraId) }
            return
        }
        if (authorizationRecovery || terminating) return
        val next = cameras.find { it.id == cameraId } ?: return
        if (next.id == selectedCamera?.id) return
        signaling?.disconnect(sessions.keys)
        signaling = null
        sessions.values.forEach(WebRtcCameraSession::close)
        sessions.clear()
        invalidateCapture()
        val generationForSourceSwitch = captureGeneration
        media?.close()
        media = null
        selectedCamera = next
        captureFailed = false
        Log.i(LOG_TAG, "event=camera_source_changed cameraId=${next.id}")
        getSharedPreferences(PREFERENCES, MODE_PRIVATE)
            .edit()
            .putString(SELECTED_CAMERA_ID, next.id)
            .apply()
        CameraRuntime.update {
            it.copy(
                activeViewers = 0,
                selectedCameraId = next.id,
                sourceLifecycle = CameraSourceLifecycle.Switching,
                cameraEnabled = false,
                startIssue = null,
                diagnostic = "Switching camera source",
            )
        }
        // CameraX unbinds asynchronously and there is no callback to await the old
        // lens's Camera2 session actually closing on the HAL -- only a best-effort
        // handoff delay. 250ms wasn't consistently enough on real hardware; 500ms
        // plus CameraXVideoCapturer's own bounded bind-retry covers the remainder.
        lifecycleScope.launch {
            delay(500)
            if (captureGeneration == generationForSourceSwitch &&
                !CameraRuntime.state.value.privacyMode &&
                selectedCamera?.id == next.id
            ) {
                startLocalPreview()
                startSignaling()
            }
        }
    }

    private fun startRuntimeAgain() {
        if (!terminating && signaling == null && !initializing && runtimeJob?.isCompleted != false) {
            onStartCommand(Intent(this, CameraForegroundService::class.java), 0, 0)
        }
    }

    private fun setLocalPrivacy(enabled: Boolean) {
        val change = privacyGate.begin(enabled) ?: return
        applyPrivacyState()
        if (authorizationRecovery || terminating || !::credential.isInitialized || !::api.isInitialized) {
            privacyGate.fail(change)
            applyPrivacyState()
            return
        }
        val requestCredential = credential
        lifecycleScope.launch {
            val result =
                withContext(Dispatchers.IO) {
                    runCatching { api.setPrivacyMode(requestCredential, enabled) }
                }
            if (credential != requestCredential || authorizationRecovery || terminating) {
                if (privacyGate.fail(change)) applyPrivacyState()
                return@launch
            }
            result.onSuccess {
                if (privacyGate.complete(change, it)) applyPrivacyState()
            }.onFailure { error ->
                if (!privacyGate.fail(change)) return@onFailure
                applyPrivacyState()
                if (error is AuthorizationLostException) {
                    requirePairing()
                } else {
                    CameraRuntime.update {
                        it.copy(
                            diagnostic =
                                if (privacyGate.privacyEnabled) {
                                    "Camera and microphone remain off. Check the connection to sync privacy or try Resume again."
                                } else {
                                    "Privacy could not be synchronized. Check the connection and try again."
                                },
                        )
                    }
                }
            }
        }
    }

    private fun hasMicrophonePermission(): Boolean =
        ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED

    private fun hasCameraPermission(): Boolean =
        ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) ==
            PackageManager.PERMISSION_GRANTED

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.createNotificationChannel(
            NotificationChannel(
                CHANNEL_ID,
                "Camera status",
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "Visible status while Beacon operates as a camera"
            },
        )
    }

    companion object {
        private const val ROTATION_CHECK_INTERVAL_MS = 24L * 60 * 60 * 1000
        private const val CHANNEL_ID = "beacon_camera_status"
        private const val NOTIFICATION_ID = 1001
        private const val ACTION_START_CAMERA = "com.beaconsecureview.camera.START_CAMERA"
        private const val ACTION_SELECT_CAMERA = "com.beaconsecureview.camera.SELECT_CAMERA"
        private const val ACTION_SET_PRIVACY = "com.beaconsecureview.camera.SET_PRIVACY"
        private const val EXTRA_CAMERA_ID = "camera_id"
        private const val EXTRA_PRIVACY_ENABLED = "privacy_enabled"
        private const val PREFERENCES = "beacon_camera_runtime"
        private const val SELECTED_CAMERA_ID = "selected_camera_id"
        private const val PENDING_PRIVACY_PAUSE = "pending_privacy_pause"
        private const val LOG_TAG = "BeaconLifecycle"
        private const val MOTION_CLIP_MAX_DURATION_MS = 20_000L
        private const val MANUAL_CLIP_MAX_DURATION_MS = 15_000L

        fun start(context: Context) {
            try {
                androidx.core.content.ContextCompat.startForegroundService(
                    context,
                    Intent(context, CameraForegroundService::class.java).setAction(ACTION_START_CAMERA),
                )
            } catch (_: RuntimeException) {
                CameraRuntime.update { if (it.cameraEnabled) it else it.copy(startIssue = CameraStartIssue.Service) }
                return
            }
            BootResume.remember(context, running = true)
        }

        fun stop(context: Context) {
            BootResume.remember(context, running = false)
            context.stopService(Intent(context, CameraForegroundService::class.java))
        }

        fun selectCamera(context: Context, cameraId: String) {
            context.startService(
                Intent(context, CameraForegroundService::class.java)
                    .setAction(ACTION_SELECT_CAMERA)
                    .putExtra(EXTRA_CAMERA_ID, cameraId),
            )
        }

        fun setPrivacyMode(context: Context, enabled: Boolean) {
            context.startService(
                Intent(context, CameraForegroundService::class.java)
                    .setAction(ACTION_SET_PRIVACY)
                    .putExtra(EXTRA_PRIVACY_ENABLED, enabled),
            )
        }


        fun restart(context: Context) {
            context.stopService(Intent(context, CameraForegroundService::class.java))
            start(context)
        }
    }
}

internal fun foregroundServiceType(captureActive: Boolean, microphoneEnabled: Boolean): Int =
    ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA or
        if (captureActive && microphoneEnabled) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        } else {
            0
        }
