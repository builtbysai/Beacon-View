package com.beaconsecureview.camera

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.fail

class EventLabelsTest {
    @Test
    fun consentAndWholeFrameEligibilityAreRequiredBeforeInference() {
        val settings = MotionSettings()
        assertEquals(emptyList(), motionCategories(false, settings) { fail("off") })
        assertEquals(emptyList(), motionCategories(true, settings.copy(enabled = false)) { fail("disabled") })
        assertEquals(emptyList(), motionCategories(true, settings.copy(ignoredZones = setOf(0))) { fail("ignored") })
        assertEquals(emptyList(), motionCategories(true, settings) { error("model unavailable") })
        assertEquals(emptyList(), motionCategories(true, settings) { null })
    }

    @Test
    fun deduplicatesAllowlistedObjectsWithoutSendingBiometricsOrScores() {
        val detections = eventLabels.map { SmartDetection(it, 0.8f) }
        assertEquals(eventLabels, motionCategories(true, MotionSettings()) {
            detections + detections + SmartDetection("face", 1f)
        })
        assertEquals(listOf("car"), motionCategories(true, MotionSettings()) {
            listOf(SmartDetection("car", 0.65f), SmartDetection("cat", Float.NaN), SmartDetection("person", 0.64f))
        })
    }
}
