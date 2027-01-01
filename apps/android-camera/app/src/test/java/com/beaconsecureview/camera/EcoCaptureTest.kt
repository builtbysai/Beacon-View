package com.beaconsecureview.camera

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class EcoCaptureTest {
    @Test
    fun activeProfileLabelReportsFallbackAndRequestedRatherThanMeasuredRate() {
        assertEquals("Eco idle · Standard camera fallback", activeCaptureProfileLabel(SensorProfile.Armed, true, "auto fps"))
        assertEquals("Eco armed · auto fps", activeCaptureProfileLabel(SensorProfile.Armed, false, "auto fps"))
        assertEquals("Eco armed · 3-3 fps requested", activeCaptureProfileLabel(SensorProfile.Armed, false, "3-3 fps requested"))
        assertEquals("Eco live · active", activeCaptureProfileLabel(SensorProfile.Live, false, "active"))
        assertEquals("", activeCaptureProfileLabel(SensorProfile.Standard, false, "active"))
    }

    @Test
    fun idleTimeoutAllowsOneStandardAttemptAndIgnoresLateWork() {
        val health = IdleAnalysisHealth()
        assertNull(health.check(0, 9000))
        health.bound(1, 0)
        assertEquals(IdleAnalysisHealth.Action.Wait, health.check(1, 2999))
        health.completed(1, 2900)
        assertEquals(IdleAnalysisHealth.Action.Wait, health.check(1, 3000))
        assertEquals(IdleAnalysisHealth.Action.RebindStandard, health.check(1, 5900))
        assertEquals(true, health.standard)
        assertNull(health.check(1, 6000))
        health.bound(2, 6000)
        health.completed(1, 8900)
        assertEquals(IdleAnalysisHealth.Action.Fail, health.check(2, 9000))
        health.bound(3, 10000)
        health.cancel()
        assertNull(health.check(3, 13000))
    }

    @Test
    fun idleOrStaleBindingPreservesCapabilityUntilActiveResult() {
        assertNull(currentClipCapability(1, 1, 1, 1, true, null))
        assertEquals(true, currentClipCapability(1, 1, 2, 2, true, true))
        assertNull(currentClipCapability(1, 1, 2, 3, true, false))
        assertNull(currentClipCapability(1, 2, 2, 2, true, true))
        assertNull(currentClipCapability(1, 1, 2, 2, false, true))
        assertEquals(false, currentClipCapability(1, 1, 3, 3, true, false))
    }

    @Test
    fun competingRequestsAndLateCallbacksCannotClearAnotherClip() {
        val owner = ClipOwner()
        val first = requireNotNull(owner.claim("first", 1))
        assertNull(owner.claim("second", 1))
        assertEquals(true, owner.owns("first"))
        assertEquals(false, owner.finish(first, 2))
        owner.cancel()
        val second = requireNotNull(owner.claim("second", 2))
        assertEquals(false, owner.finish(first, 2))
        assertEquals(true, owner.owns("second"))
        assertEquals(true, owner.finish(second, 2))
        assertEquals(false, owner.finish(second, 2))
    }

    @Test
    fun idleAndHeatSkipClassificationAndRecoveryRequiresAllPermissions() {
        for (mode in SensorProfile.values()) {
            assertEquals(mode in listOf(SensorProfile.Standard, SensorProfile.Event, SensorProfile.Live, SensorProfile.Cooling),
                allowsEventClassification(mode))
        }
        assertEquals(false, captureAllowed(false, false, true))
        assertEquals(false, captureAllowed(true, true, true))
        assertEquals(false, captureAllowed(true, false, false))
        assertEquals(true, captureAllowed(true, false, true))
    }

    @Test
    fun standardCaptureRequiresCoolingAndPermissionEvenWithViewerAndClipDemand() {
        val policy = EcoCapturePolicy()
        fun checkAt(now: Long, heat: String?, allowed: Boolean = true) =
            policy.decide(now, false, 1, true, heat, allowed)

        assertEquals(SensorProfile.Stopped, checkAt(0, "severe"))
        assertEquals(SensorProfile.Stopped, checkAt(59_999, "none"))
        assertEquals(SensorProfile.Stopped, checkAt(60_000, null))
        assertEquals(SensorProfile.Stopped, checkAt(60_001, "light", false))
        assertEquals(SensorProfile.Standard, checkAt(60_002, "light"))
        assertEquals(SensorProfile.Stopped, checkAt(70_000, "critical", false))
        assertEquals(SensorProfile.Stopped, checkAt(70_001, "none"))
    }

    @Test
    fun authorizedDemandAndRepeatedEventsHoldTheSensorWithoutFlapping() {
        val policy = EcoCapturePolicy()
        fun at(ms: Long, viewers: Int = 0, recording: Boolean = false, thermal: String? = "none", allowed: Boolean = true) =
            policy.decide(ms, true, viewers, recording, thermal, allowed)
        assertEquals(SensorProfile.Armed, at(0))
        assertEquals(SensorProfile.Live, at(1, 1))
        assertEquals(SensorProfile.Cooling, at(2))
        policy.event(14_000)
        policy.event(23_000)
        assertEquals(SensorProfile.Cooling, at(37_999))
        assertEquals(SensorProfile.Armed, at(38_000))
        assertEquals(SensorProfile.Event, at(39_000, recording = true))
        assertEquals(SensorProfile.Limited, at(39_010, 1, thermal = null))
        assertEquals(SensorProfile.Limited, at(39_020, 1, thermal = "moderate"))
        assertEquals(SensorProfile.Stopped, at(39_030, 1, thermal = "severe"))
        assertEquals(SensorProfile.Stopped, policy.decide(40_000, false, 1, false, "severe", true))
        assertEquals(SensorProfile.Stopped, at(90_000, 1))
        assertEquals(SensorProfile.Stopped, at(100_000, 1, thermal = null))
        assertEquals(SensorProfile.Live, at(101_000, 1))
        assertEquals(SensorProfile.Stopped, at(101_100, 1, allowed = false))
        assertEquals(SensorProfile.Armed, at(101_200))
        assertEquals(SensorProfile.Standard, policy.decide(102_000, false, 0, false, null, true))
    }

    @Test
    fun hardwareSelectionAndSyntheticThirtyFpsInput() {
        assertEquals(5..10, supportedEcoRange(listOf(15..30, 5..10, 10..15), 15))
        assertNull(supportedEcoRange(listOf(30..30), 15))
        var last = Long.MIN_VALUE
        val samples = (0 until 1800).count { frame ->
            val now = frame * 1_000_000_000L / 30
            analysisDue(last, now, SensorProfile.Armed).also { if (it) last = now }
        }
        assertEquals(120, samples)
        assertEquals(false, analysisDue(last, 61_000_000_000L, SensorProfile.Stopped))
    }

    @Test
    fun unsupportedRateFallsBackWithoutChangingPrivacyOrDemand() {
        val advertised = listOf(5..10, 15..30, 24..24)
        for (mode in listOf(SensorProfile.Armed, SensorProfile.Limited)) {
            assertEquals(5..10, requestedSensorRange(mode, advertised, 0))
            assertNull(requestedSensorRange(mode, advertised, 1))
            assertNull(requestedSensorRange(mode, advertised, 2))
            assertNull(requestedSensorRange(mode, emptyList(), 0))
        }
        for (mode in listOf(SensorProfile.Stopped, SensorProfile.Live, SensorProfile.Event, SensorProfile.Standard)) {
            assertNull(requestedSensorRange(mode, advertised, 0))
        }
        assertEquals(false, allowsEventClassification(SensorProfile.Armed))
        assertEquals(false, analysisDue(0, 1_000_000_000L, SensorProfile.Stopped))
    }
}
