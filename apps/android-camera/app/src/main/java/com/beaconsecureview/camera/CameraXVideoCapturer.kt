package com.beaconsecureview.camera

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.util.Size
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.video.FallbackStrategy
import androidx.camera.video.FileOutputOptions
import androidx.camera.video.Quality
import androidx.camera.video.QualitySelector
import androidx.camera.video.Recorder
import androidx.camera.video.Recording
import androidx.camera.video.VideoCapture
import androidx.camera.video.VideoRecordEvent
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import org.webrtc.CapturerObserver
import org.webrtc.JavaI420Buffer
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoCapturer
import org.webrtc.VideoFrame
import java.io.File
import java.nio.ByteBuffer
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class CameraXVideoCapturer(
    private val context: Context,
    private val lifecycleOwner: LifecycleOwner,
    private val previewView: PreviewView,
    private val cameraSelector: CameraSelector,
    private val onClipBound: (Long, Boolean) -> Unit,
    private val onCaptureStarted: (Boolean) -> Unit,
    private val onMotionDetected: (Float, List<String>) -> Unit,
    private val motionSettings: () -> MotionSettings,
    initialProfile: SensorProfile = SensorProfile.Standard,
) : VideoCapturer {
    private val analysisExecutor = Executors.newSingleThreadExecutor()
    private var observer: CapturerObserver? = null
    private var provider: ProcessCameraProvider? = null
    private var analysis: ImageAnalysis? = null
    private var lastFrameTimestamp = 0L
    private var lastAnalysisTimestamp = Long.MIN_VALUE
    @Volatile private var profile = initialProfile
    @Volatile private var binding = 0L
    internal val bindingRevision: Long get() = binding
    private var initialWidth = 0
    private var initialHeight = 0
    private var initialFps = 0
    private val health = IdleAnalysisHealth()
    private val monitor = Handler(Looper.getMainLooper())
    private val sensorMode: SensorProfile
        get() = if (profile == SensorProfile.Armed && health.standard) SensorProfile.Standard else profile

    private fun watchIdle(revision: Long) {
        if (disposed.get() || revision != binding || profile != SensorProfile.Armed) return
        when (health.check(revision, android.os.SystemClock.elapsedRealtime())) {
            IdleAnalysisHealth.Action.Wait -> monitor.postDelayed({ watchIdle(revision) }, 1000L)
            IdleAnalysisHealth.Action.RebindStandard -> {
                CameraRuntime.update { it.copy(energyLabel = "Eco idle stalled · recovering") }
                rebind()
            }
            IdleAnalysisHealth.Action.Fail -> onCaptureStarted(false)
            null -> Unit
        }
    }

    internal fun adjustProfile(next: SensorProfile): Boolean {
        if (disposed.get() || next == SensorProfile.Stopped) return false
        if (next == profile) return true
        val previous = profile
        if (activeRecording != null) return false
        profile = next
        // Never unbind a recorder from a clip in progress. Its Finalize
        // callback re-evaluates demand. Severe heat uses full service stop.
        if (previous == SensorProfile.Standard || next == SensorProfile.Standard ||
            previous == SensorProfile.Armed || next == SensorProfile.Armed ||
            previous == SensorProfile.Limited || next == SensorProfile.Limited) {
            rebind()
        }
        return true
    }

    private fun rebind() {
        if (initialWidth == 0 || disposed.get()) return
        binding++
        recorder = null
        monitor.removeCallbacksAndMessages(null)
        health.cancel()
        val small = sensorMode == SensorProfile.Armed || sensorMode == SensorProfile.Limited
        attemptBind(
            if (small) minOf(initialWidth, 640) else initialWidth,
            if (small) minOf(initialHeight, 480) else initialHeight,
            if (small) minOf(initialFps, profile.fps) else initialFps,
            attempt = 0,
            revision = binding,
        )
    }

    private val disposed = AtomicBoolean(false)
    private val captureStartReported = AtomicBoolean(false)
    private val motionDetector = ConfiguredMotionDetector()
    private val labelConsent = EventLabelConsent(context)
    private var smartDetector: SmartDetector? = null
    private var smartDetectorInitAttempted = false
    @Volatile
    private var readyRevision = -1L
    private var recorder: Recorder? = null
    private var activeRecording: Recording? = null
    private val recordingHandler = Handler(Looper.getMainLooper())
    private var recordingTimeout: Runnable? = null

    /** False either before capture starts or on any device whose camera HAL
     * doesn't support the extra concurrent stream Recorder needs alongside
     * the live preview and analysis streams this class already binds --
     * on-device clip recording just silently stays unavailable there, the
     * same as it would if the motion-triggering setting were off. */
    val clipRecordingAvailable: Boolean
        get() = !disposed.get() && recorder != null && readyRevision == binding

    override fun initialize(
        surfaceTextureHelper: SurfaceTextureHelper?,
        applicationContext: Context,
        capturerObserver: CapturerObserver,
    ) {
        observer = capturerObserver
    }

    override fun startCapture(width: Int, height: Int, framerate: Int) {
        initialWidth = width
        initialHeight = height
        initialFps = framerate
        rebind()
    }

    // A prior lens's Camera2 session close (from ProcessCameraProvider.unbindAll()
    // during a flip) completes asynchronously on the camera HAL -- there is no
    // callback to await, only a best-effort handoff delay upstream in
    // CameraForegroundService.selectCamera(). On some devices, especially under
    // thermal load, that window still isn't enough and bindToLifecycle throws
    // (e.g. CAMERA_IN_USE) instead of the crash this used to surface as. One
    // bounded retry after a short backoff resolves that without giving up on
    // the flip outright.
    private fun attemptBind(width: Int, height: Int, framerate: Int, attempt: Int, revision: Long) {
        if (disposed.get()) return
        val future = ProcessCameraProvider.getInstance(context)
        future.addListener(
            {
                runCatching {
                    if (disposed.get() || revision != binding || activeRecording != null) return@runCatching
                    val cameraProvider = future.get()
                    provider = cameraProvider
                    val resolutionSelector =
                        ResolutionSelector.Builder()
                            .setResolutionStrategy(
                                ResolutionStrategy(
                                    Size(width, height),
                                    if (sensorMode == SensorProfile.Armed || sensorMode == SensorProfile.Limited)
                                        ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER
                                    else ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER,
                                ),
                            )
                            .build()
                    val idle = profile == SensorProfile.Armed
                    val restricted = sensorMode == SensorProfile.Armed || sensorMode == SensorProfile.Limited
                    val advertised = if (restricted && attempt == 0) runCatching {
                        cameraSelector.filter(cameraProvider.availableCameraInfos).first().supportedFrameRateRanges
                            .map { it.lower..it.upper }
                    }.getOrDefault(emptyList()) else emptyList()
                    val target = requestedSensorRange(sensorMode, advertised, attempt)
                    val preview =
                        Preview.Builder()
                            .apply {
                                if (target != null) setTargetFrameRate(android.util.Range(target.first, target.last))
                            }
                            .setResolutionSelector(resolutionSelector)
                            .build()
                            .also { it.setSurfaceProvider(previewView.surfaceProvider) }
                    if (disposed.get()) return@runCatching
                    val imageAnalysis =
                        ImageAnalysis.Builder()
                            .setResolutionSelector(resolutionSelector)
                            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                            .build()
                            .also {
                                it.setAnalyzer(analysisExecutor) { image ->
                                    if (revision != binding || disposed.get()) image.close()
                                    else publish(image, framerate, revision)
                                }
                            }
                    analysis?.clearAnalyzer()
                    analysis = imageAnalysis
                    cameraProvider.unbindAll()
                    // Clip recording rides as a 3rd concurrent use case
                    // alongside the live preview/analysis streams this
                    // class already binds -- bound once, up front, staying
                    // idle (no file, no encoder work) until a motion report
                    // actually starts a recording. Not every camera HAL
                    // guarantees a 3rd concurrent stream, so a device that
                    // can't bind it here just never gets clip recording;
                    // the live preview/analysis pair it falls back to is
                    // exactly what this method always bound before.
                    val recorderCandidate =
                        Recorder.Builder()
                            .setQualitySelector(
                                QualitySelector.fromOrderedList(
                                    listOf(Quality.SD, Quality.HD),
                                    FallbackStrategy.lowerQualityOrHigherThan(Quality.SD),
                                ),
                            )
                            .build()
                    val videoCapture = VideoCapture.withOutput(recorderCandidate)
                    val boundWithRecorder =
                        runCatching {
                            if (sensorMode != SensorProfile.Armed) cameraProvider.bindToLifecycle(
                                lifecycleOwner,
                                cameraSelector,
                                preview,
                                imageAnalysis,
                                videoCapture,
                            )
                        }
                    if (sensorMode != SensorProfile.Armed && boundWithRecorder.isSuccess) {
                        readyRevision = revision
                        recorder = recorderCandidate
                    } else {
                        recorder = null
                        cameraProvider.unbindAll()
                        cameraProvider.bindToLifecycle(
                            lifecycleOwner,
                            cameraSelector,
                            preview,
                            imageAnalysis,
                        )
                    }
                    if (disposed.get() || revision != binding) return@runCatching
                    if (idle) {
                        health.bound(revision, android.os.SystemClock.elapsedRealtime())
                        watchIdle(revision)
                    }
                    if (idle && health.standard) {
                        CameraRuntime.update { it.copy(energyLabel = "Eco idle · Standard camera fallback") }
                    } else if (profile != SensorProfile.Standard) {
                        val rate = if (restricted) target?.let { "${it.first}–${it.last} fps requested" } ?: "auto fps" else "active"
                        CameraRuntime.update { it.copy(energyLabel = "${profile.label} · $rate") }
                    } else CameraRuntime.update { it.copy(energyLabel = "") }
                    if (sensorMode != SensorProfile.Armed) onClipBound(revision, recorder != null)
                    observer?.onCapturerStarted(true)
                }.onFailure {
                    if (disposed.get() || revision != binding) return@onFailure
                    if (attempt < MAX_BIND_ATTEMPTS && !disposed.get()) {
                        Handler(Looper.getMainLooper()).postDelayed(
                            { attemptBind(width, height, framerate, attempt + 1, revision) },
                            BIND_RETRY_DELAY_MS * (attempt + 1),
                        )
                        return@onFailure
                    }
                    observer?.onCapturerStarted(false)
                    onCaptureStarted(false)
                }
            },
            ContextCompat.getMainExecutor(context),
        )
    }

    override fun stopCapture() {
        binding++
        monitor.removeCallbacksAndMessages(null)
        health.cancel()
        initialWidth = 0
        stopClipRecording()
        recorder = null
        val stopped = CountDownLatch(1)
        val stop = Runnable {
            analysis?.clearAnalyzer()
            analysis = null
            smartDetector?.close()
            smartDetector = null
            smartDetectorInitAttempted = false
            provider?.unbindAll()
            runCatching { analysisExecutor.submit {}.get(2, TimeUnit.SECONDS) }
            analysisExecutor.shutdown()
            observer?.onCapturerStopped()
            stopped.countDown()
        }
        if (Looper.myLooper() == Looper.getMainLooper()) stop.run()
        else {
            ContextCompat.getMainExecutor(context).execute(stop)
            stopped.await(3, TimeUnit.SECONDS)
        }
    }

    override fun changeCaptureFormat(width: Int, height: Int, framerate: Int) = Unit

    override fun dispose() {
        if (!disposed.compareAndSet(false, true)) return
        stopCapture()
    }

    override fun isScreencast(): Boolean = false

    /** Starts recording a local clip to `outputFile`, auto-stopping after
     * `maxDurationMs` if `stopClipRecording` isn't called first. Returns
     * false immediately (without touching the file) when this device never
     * bound the extra recording stream, or a clip is already in progress --
     * either way, `onFinalized` never fires. Otherwise it fires exactly
     * once, with `success=false` on any encoder/storage failure. A failed
     * or skipped clip never affects the live capture this class also
     * drives -- that's the entire point of keeping Recorder a 3rd,
     * independent use case rather than something the live pipeline itself
     * depends on. */
    fun startClipRecording(
        outputFile: File,
        maxDurationMs: Long,
        audioEnabled: Boolean,
        onFinalized: (durationMs: Long, success: Boolean) -> Unit,
    ): Boolean {
        if (!clipRecordingAvailable) return false
        val activeRecorder = recorder ?: return false
        if (activeRecording != null) return false
        val pending =
            runCatching {
                activeRecorder.prepareRecording(context, FileOutputOptions.Builder(outputFile).build())
            }.getOrNull() ?: return false
        val withAudio =
            if (audioEnabled) {
                try {
                    pending.withAudioEnabled()
                } catch (denied: SecurityException) {
                    pending
                }
            } else {
                pending
            }
        val recording =
            runCatching {
                withAudio.start(ContextCompat.getMainExecutor(context)) { event ->
                    if (event is VideoRecordEvent.Finalize) {
                        recordingTimeout?.let { recordingHandler.removeCallbacks(it) }
                        recordingTimeout = null
                        if (activeRecording == null) return@start
                        activeRecording = null
                        onFinalized(
                            TimeUnit.NANOSECONDS.toMillis(event.recordingStats.recordedDurationNanos),
                            !event.hasError(),
                        )
                    }
                }
            }.getOrNull() ?: return false
        activeRecording = recording
        val timeout = Runnable { stopClipRecording() }
        recordingTimeout = timeout
        recordingHandler.postDelayed(timeout, maxDurationMs)
        return true
    }

    fun stopClipRecording() {
        recordingTimeout?.let { recordingHandler.removeCallbacks(it) }
        recordingTimeout = null
        activeRecording?.stop()
    }

    /** Lazily creates the real detector only when BuildConfig.SMART_DETECTION_ENABLED
     * is on for this build -- never attempted otherwise, so a normal build never
     * touches the (also normally absent) model asset. A load failure disables the
     * experiment for this capture session rather than crashing capture. */
    private fun smartDetectorOrNull(): SmartDetector? {
        if (!BuildConfig.SMART_DETECTION_ENABLED) return null
        if (!smartDetectorInitAttempted) {
            smartDetectorInitAttempted = true
            smartDetector =
                runCatching { SmartDetector.create(context) }
                    .onFailure { Log.w(LOG_TAG, "event=smart_detector_init_failed") }
                    .getOrNull()
        }
        return smartDetector
    }

    private fun publish(image: ImageProxy, framerate: Int, revision: Long) {
        try {
            if (disposed.get() || revision != binding) return
            val mode = profile
            if (!analysisDue(lastAnalysisTimestamp, image.imageInfo.timestamp, mode)) return
            lastAnalysisTimestamp = image.imageInfo.timestamp
            val settings = motionSettings()
            val confidence = motionDetector.analyze(
                settings,
                image.planes[0].buffer,
                image.planes[0].rowStride,
                image.planes[0].pixelStride,
                image.width,
                image.height,
                image.imageInfo.timestamp,
                rotationDegrees = image.imageInfo.rotationDegrees,
            )
            if (disposed.get() || revision != binding) return
            if (mode == SensorProfile.Armed) health.completed(revision, android.os.SystemClock.elapsedRealtime())
            if (confidence != null) {
                val categories = motionCategories(
                    allowsEventClassification(mode) && BuildConfig.SMART_DETECTION_ENABLED && labelConsent.enabled,
                    settings,
                ) { smartDetectorOrNull()?.analyze(image) }
                if (!disposed.get() && revision == binding) onMotionDetected(confidence, categories)
            }
            if (disposed.get() || revision != binding) return
            if (mode == SensorProfile.Armed) {
                // The local CameraX preview remains visible. No I420 allocation,
                // color copies or WebRTC submission while no one is viewing.
                if (captureStartReported.compareAndSet(false, true)) onCaptureStarted(true)
                return
            }
            val frameLimit = if (mode == SensorProfile.Limited) minOf(15, framerate) else framerate
            val minimumInterval = 1_000_000_000L / frameLimit.coerceAtLeast(1)
            if (image.imageInfo.timestamp - lastFrameTimestamp < minimumInterval) return
            lastFrameTimestamp = image.imageInfo.timestamp
            val buffer = JavaI420Buffer.allocate(image.width, image.height)
            copyPlane(
                image.planes[0].buffer,
                image.planes[0].rowStride,
                image.planes[0].pixelStride,
                buffer.dataY,
                buffer.strideY,
                image.width,
                image.height,
            )
            copyPlane(
                image.planes[1].buffer,
                image.planes[1].rowStride,
                image.planes[1].pixelStride,
                buffer.dataU,
                buffer.strideU,
                image.width / 2,
                image.height / 2,
            )
            copyPlane(
                image.planes[2].buffer,
                image.planes[2].rowStride,
                image.planes[2].pixelStride,
                buffer.dataV,
                buffer.strideV,
                image.width / 2,
                image.height / 2,
            )
            val frame =
                VideoFrame(
                    buffer,
                    image.imageInfo.rotationDegrees,
                    image.imageInfo.timestamp,
                )
            if (!disposed.get() && revision == binding) observer?.onFrameCaptured(frame)
            if (captureStartReported.compareAndSet(false, true)) {
                onCaptureStarted(true)
            }
            frame.release()
        } finally {
            image.close()
        }
    }

    private fun copyPlane(
        source: ByteBuffer,
        sourceStride: Int,
        pixelStride: Int,
        target: ByteBuffer,
        targetStride: Int,
        width: Int,
        height: Int,
    ) {
        val sourceOffset = source.position()
        if (pixelStride == 1) {
            for (row in 0 until height) {
                val sourceRow = source.duplicate()
                sourceRow.position(sourceOffset + row * sourceStride)
                sourceRow.limit(sourceRow.position() + width)
                val targetRow = target.duplicate()
                targetRow.position(row * targetStride)
                targetRow.put(sourceRow)
            }
            return
        }
        for (row in 0 until height) {
            for (column in 0 until width) {
                target.put(
                    row * targetStride + column,
                    source.get(sourceOffset + row * sourceStride + column * pixelStride),
                )
            }
        }
    }

    private companion object {
        const val MAX_BIND_ATTEMPTS = 2
        const val BIND_RETRY_DELAY_MS = 300L
        const val LOG_TAG = "BeaconLifecycle"
    }
}
