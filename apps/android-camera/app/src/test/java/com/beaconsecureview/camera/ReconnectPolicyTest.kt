package com.beaconsecureview.camera

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ReconnectPolicyTest {
    @Test
    fun retryDelayUsesBoundedExponentialBackoff() {
        assertEquals(1_000, retryDelayMillis(0, 0.5))
        assertEquals(16_000, retryDelayMillis(4, 0.5))
        assertEquals(20_000, retryDelayMillis(50, 1.0))
    }

    @Test
    fun newGenerationInvalidatesStaleWork() {
        val generations = RetryGeneration()
        val first = generations.next()
        val second = generations.next()
        assertFalse(generations.isCurrent(first))
        assertTrue(generations.isCurrent(second))
        generations.cancel()
        assertFalse(generations.isCurrent(second))
    }

    @Test
    fun queuedSocketCallbacksCannotEscapeDisconnectOrReplacement() {
        val generations = RetryGeneration()
        val events = mutableListOf<String>()
        val original = generations.next()
        val staleOpen = generations.guard(original) { events += "old-open" }
        val stalePrivacy = generations.guard(original) { events += "old-privacy" }
        generations.cancel()
        val replacement = generations.next()
        val newReady = generations.guard(replacement) { events += "new-ready" }
        staleOpen.run()
        stalePrivacy.run()
        newReady.run()
        generations.cancel()
        newReady.run()
        assertEquals(listOf("new-ready"), events)
    }

    @Test
    fun onlyOneReconnectMayBeScheduledAtATime() {
        val gate = RetryGate()
        assertTrue(gate.schedule())
        assertFalse(gate.schedule())
        gate.clear()
        assertTrue(gate.schedule())
    }
}
