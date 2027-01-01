package com.beaconsecureview.camera

import android.content.Context

internal class EcoPreference(context: Context) {
    private val prefs = context.getSharedPreferences("capture_eco", Context.MODE_PRIVATE)
    var enabled: Boolean
        get() = prefs.getBoolean("eco", false)
        set(value) { prefs.edit().putBoolean("eco", value).apply() }
}

enum class SensorProfile(val label: String, val fps: Int) {
    Standard("Standard", 24),
    Armed("Eco armed", 3),
    Live("Eco live", 24),
    Event("Eco event", 24),
    Cooling("Eco cooldown", 24),
    Limited("Heat limited", 15),
    Stopped("Cooling: paused", 0),
}

/** The binding, not requested demand, owns this label. A fallback must never
 * claim the low sensor rate, and an automatic range is not a measured fps. */
internal fun activeCaptureProfileLabel(profile: SensorProfile, standardFallback: Boolean, rate: String): String =
    when {
        standardFallback && profile == SensorProfile.Armed -> "Eco idle · Standard camera fallback"
        profile == SensorProfile.Standard -> ""
        else -> "${profile.label} · $rate"
    }

internal class EcoCapturePolicy {
    private var holdUntil = 0L
    private var recoverAfter = 0L
    private var paused = false

    fun event(now: Long) { holdUntil = maxOf(holdUntil, now + 15_000L) }

    fun decide(
        now: Long,
        enabled: Boolean,
        viewers: Int,
        recording: Boolean,
        thermal: String?,
        permitted: Boolean,
    ): SensorProfile {
        if (thermal in setOf("severe", "critical", "emergency", "shutdown")) {
            paused = true
            recoverAfter = now + 60_000L
        }
        if (!permitted) {
            holdUntil = 0
            return SensorProfile.Stopped
        }
        if (paused) {
            if (thermal !in listOf("none", "light") || now < recoverAfter) return SensorProfile.Stopped
            paused = false
        }
        if (!enabled) {
            holdUntil = 0
            paused = false
            recoverAfter = 0
            return SensorProfile.Standard
        }
        if (viewers > 0 || recording) holdUntil = maxOf(holdUntil, now + 15_000L)
        if (viewers == 0 && !recording && now >= holdUntil) return SensorProfile.Armed
        if (thermal !in listOf("none", "light")) return SensorProfile.Limited
        if (recording) return SensorProfile.Event
        if (viewers > 0) return SensorProfile.Live
        return SensorProfile.Cooling
    }
}

// CameraX ranges are requests, not measured rates. Some HALs advertise a
// range but cannot negotiate it alongside Preview and ImageAnalysis.
// Keep low resolution and idle sampling on fallback, without retrying the
// incompatible constraint or binding a recorder while armed.
internal fun requestedSensorRange(
    profile: SensorProfile, ranges: List<IntRange>, attempt: Int,
): IntRange? {
    if (attempt != 0 || (profile != SensorProfile.Armed && profile != SensorProfile.Limited)) return null
    return supportedEcoRange(ranges, 15)
}

internal fun supportedEcoRange(ranges: List<IntRange>, cap: Int): IntRange? =
    ranges.filter { it.first >= 1 && it.last in it.first..cap }
        .minWithOrNull(compareBy<IntRange> { it.last }.thenBy { it.first })

internal fun analysisDue(previous: Long, now: Long, profile: SensorProfile): Boolean =
    profile != SensorProfile.Stopped && (profile != SensorProfile.Armed || previous == Long.MIN_VALUE ||
        now < previous || now - previous >= 500_000_000L)

internal fun allowsEventClassification(profile: SensorProfile): Boolean =
    profile == SensorProfile.Standard || profile == SensorProfile.Live ||
        profile == SensorProfile.Event || profile == SensorProfile.Cooling

internal fun captureAllowed(foreground: Boolean, privateMode: Boolean, permission: Boolean): Boolean =
    foreground && !privateMode && permission

/** Main-thread owner. A late finalize must never release a newer request. */
internal class ClipOwner {
    class Ticket(val id: String, val generation: Int)
    private var current: Ticket? = null

    fun claim(id: String, generation: Int): Ticket? {
        if (current != null) return null
        return Ticket(id, generation).also { current = it }
    }

    fun owns(id: String) = current?.id == id

    fun finish(ticket: Ticket, generation: Int): Boolean {
        if (current !== ticket || ticket.generation != generation) return false
        current = null
        return true
    }

    fun cancel() { current = null }
}

internal fun currentClipCapability(
    generation: Int, currentGeneration: Int, revision: Long, currentRevision: Long,
    authorized: Boolean, outcome: Boolean?,
): Boolean? = outcome?.takeIf {
    authorized && generation == currentGeneration && revision == currentRevision
}

// Main-thread binding decisions. Only the analyzer writes the completion time.
// A new window isolates late analysis from a previous camera configuration.
internal class IdleAnalysisHealth {
    private class Window(val revision: Long, now: Long) {
        @Volatile var completedAt = now
    }

    enum class Action { Wait, RebindStandard, Fail }

    @Volatile private var window: Window? = null
    var standard = false
        private set

    fun bound(revision: Long, now: Long) {
        window = Window(revision, now)
    }

    fun cancel() {
        window = null
    }

    fun completed(revision: Long, now: Long) {
        window?.takeIf { it.revision == revision }?.completedAt = now
    }

    fun check(revision: Long, now: Long): Action? {
        val current = window?.takeIf { it.revision == revision } ?: return null
        if (now - current.completedAt < 3_000L) return Action.Wait
        cancel()
        if (standard) return Action.Fail
        standard = true
        return Action.RebindStandard
    }
}
