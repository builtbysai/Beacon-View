package com.beaconsecureview.camera

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class LocalDiagnosticsTest {
    @Test
    fun disabledBuildAndRevokedSessionsCannotCollect() {
        val blocked = LocalDiagnostics(false) { error("clock accessed") }
        blocked.consent(true)
        assertNull(blocked.begin(LocalDiagnostics.Phase.Join))
        val metrics = LocalDiagnostics(true) { 100 }
        val join = LocalDiagnostics.Phase.Join
        assertNull(metrics.begin(join))
        metrics.consent(true)
        val pending = metrics.begin(join)
        metrics.finish(metrics.begin(join), true)
        metrics.consent(false)
        metrics.consent(true)
        metrics.finish(pending, true)
        assertEquals(listOf(0, 0, 0, 0), metrics.snapshot(join))
    }

    @Test
    fun bucketsAreBoundedAndCallbacksCountOnlyOnce() {
        var now = 0L
        val metrics = LocalDiagnostics(true) { now }
        metrics.consent(true)
        val join = LocalDiagnostics.Phase.Join
        for (duration in listOf(999L, 1000L, 2999L, 3000L)) {
            val attempt = metrics.begin(join)
            now += duration
            metrics.finish(attempt, true)
            metrics.finish(attempt, false)
        }
        repeat(1100) { metrics.finish(metrics.begin(LocalDiagnostics.Phase.Reconnect), false) }
        assertEquals(listOf(1, 2, 1, 0), metrics.snapshot(join))
        assertEquals(listOf(0, 0, 0, 999), metrics.snapshot(LocalDiagnostics.Phase.Reconnect))
    }
}
