package com.beaconsecureview.camera

/** No persistence or exporter. Consent expires with this process. */
internal class LocalDiagnostics(private val allowed: Boolean, private val clockMs: () -> Long) {
    enum class Phase { Join, Reconnect }
    enum class Outcome { UnderSecond, UnderThreeSeconds, Slower, Failed }
    class Attempt internal constructor(internal val epoch: Long, internal val phase: Phase, internal val start: Long) {
        internal var finished = false
    }

    private val counts = Array(Phase.values().size) { IntArray(Outcome.values().size) }
    private var epoch = 0L
    private var enabled = false

    @Synchronized fun consent(value: Boolean) {
        enabled = allowed && value
        epoch++
        counts.forEach { it.fill(0) }
    }

    @Synchronized fun begin(phase: Phase): Attempt? =
        if (enabled) Attempt(epoch, phase, clockMs()) else null

    @Synchronized fun finish(attempt: Attempt?, success: Boolean) {
        if (attempt == null || !enabled || attempt.epoch != epoch || attempt.finished) return
        attempt.finished = true
        val elapsed = clockMs() - attempt.start
        val outcome = when {
            !success -> Outcome.Failed
            elapsed < 0 -> return
            elapsed < 1_000 -> Outcome.UnderSecond
            elapsed < 3_000 -> Outcome.UnderThreeSeconds
            else -> Outcome.Slower
        }
        val buckets = counts[attempt.phase.ordinal]
        if (buckets[outcome.ordinal] < 999) buckets[outcome.ordinal]++
    }

    @Synchronized fun snapshot(phase: Phase) = counts[phase.ordinal].toList()
    @Synchronized fun optedIn() = enabled
}

// A peer can change state on a different thread while the camera closes.
// Serialize only bookkeeping. Never hold this lock across peer or UI calls.
internal class PeerTiming(private val metrics: LocalDiagnostics) {
    private var pending: LocalDiagnostics.Attempt? = null
    private var retired = false

    @Synchronized fun begin(phase: LocalDiagnostics.Phase) {
        if (!retired) pending = metrics.begin(phase)
    }

    @Synchronized fun finish(success: Boolean) {
        val attempt = pending ?: return
        pending = null
        metrics.finish(attempt, success)
    }

    @Synchronized fun close() {
        retired = true
        pending = null
    }
}

internal val localDiagnostics = LocalDiagnostics(BuildConfig.DEBUG) { android.os.SystemClock.elapsedRealtime() }
