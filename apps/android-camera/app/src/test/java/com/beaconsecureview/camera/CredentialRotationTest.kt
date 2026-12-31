package com.beaconsecureview.camera

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

class CredentialRotationTest {
    private class Journal : RotationJournal {
        var current = "old"
        var candidate: String? = null
        var failPersist = false
        var failPromote = false
        val events = mutableListOf<String>()
        override fun pending(current: String) = candidate.takeIf { this.current == current }
        override fun persist(current: String, candidate: String): Boolean {
            if (this.current != current || failPersist) return false
            events += "persist"
            this.candidate = candidate
            return true
        }
        override fun promote(current: String, candidate: String): Boolean {
            if (this.current != current || this.candidate != candidate || failPromote) return false
            events += "promote"
            this.current = candidate
            this.candidate = null
            return true
        }
        override fun discard(current: String, candidate: String): Boolean {
            if (this.current != current || this.candidate != candidate) return false
            events += "discard"
            this.candidate = null
            return true
        }
    }

    private class Transport(val journal: Journal) : RotationTransport {
        var response = PrepareRotation.Prepared
        var commitResponse = CommitRotation.Committed
        var clearBeforeCommit = false
        var throwCommit = false
        override fun prepare(current: String, candidate: String): PrepareRotation {
            assertEquals(candidate, journal.pending(current))
            journal.events += "prepare"
            return response
        }
        override fun commit(candidate: String): CommitRotation {
            assertEquals(candidate, journal.candidate)
            journal.events += "commit"
            if (clearBeforeCommit) {
                journal.current = ""
                journal.candidate = null
            }
            if (throwCommit) error("synthetic lost response")
            return commitResponse
        }
    }

    private fun rotation(journal: Journal, transport: Transport) =
        CredentialRotationCoordinator(journal, transport) { "candidate" }

    @Test fun `candidate is durable before preparation and promoted only after commit`() {
        val journal = Journal()
        val result = rotation(journal, Transport(journal)).rotate("old")
        assertEquals("candidate", assertIs<RotationResult.Changed>(result).credential)
        assertEquals(listOf("persist", "prepare", "commit", "promote"), journal.events)
        assertNull(journal.candidate)
    }

    @Test fun `storage failure prevents network rotation`() {
        val journal = Journal().apply { failPersist = true }
        assertEquals(RotationResult.Deferred, rotation(journal, Transport(journal)).rotate("old"))
        assertTrue(journal.events.isEmpty())
        assertEquals("old", journal.current)
    }

    @Test fun `lost commit response recovers first after restart without a new proposal`() {
        val journal = Journal()
        val transport = Transport(journal).apply { throwCommit = true }
        assertEquals(RotationResult.Deferred, rotation(journal, transport).rotate("old"))
        assertEquals("candidate", journal.candidate)
        assertEquals("old", journal.current)
        transport.throwCommit = false
        assertIs<RotationResult.Changed>(CredentialRotationCoordinator(journal, transport) {
            error("should not generate another candidate")
        }.rotate("old"))
        assertEquals(listOf("persist", "prepare", "commit", "commit", "promote"), journal.events)
    }

    @Test fun `expired pending is prepared again using the same durable candidate`() {
        val journal = Journal().apply { candidate = "candidate" }
        var calls = 0
        val transport = object : RotationTransport {
            override fun prepare(current: String, candidate: String): PrepareRotation {
                assertEquals("candidate", candidate)
                return PrepareRotation.Prepared
            }
            override fun commit(candidate: String): CommitRotation =
                if (++calls == 1) CommitRotation.Unauthorized else CommitRotation.Committed
        }
        assertIs<RotationResult.Changed>(rotationWith(journal, transport).rotate("old"))
        assertEquals(2, calls)
    }

    private fun rotationWith(journal: Journal, transport: RotationTransport) =
        CredentialRotationCoordinator(journal, transport) { error("pending candidate must be reused") }

    @Test fun `not due discards only journal while current remains valid`() {
        val journal = Journal()
        val transport = Transport(journal).apply { response = PrepareRotation.NotDue }
        assertEquals(RotationResult.Unchanged, rotation(journal, transport).rotate("old"))
        assertEquals("old", journal.current)
        assertNull(journal.candidate)
    }

    @Test fun `older server defers existing pending and never downgrades`() {
        val journal = Journal().apply { candidate = "candidate" }
        val transport = Transport(journal).apply { commitResponse = CommitRotation.Unsupported }
        assertEquals(RotationResult.Deferred, rotation(journal, transport).rotate("old"))
        assertEquals("candidate", journal.candidate)
        assertEquals(listOf("commit"), journal.events)
    }

    @Test fun `explicit rejection of both known credentials does not promote`() {
        val journal = Journal().apply { candidate = "candidate" }
        val transport = Transport(journal).apply {
            commitResponse = CommitRotation.Unauthorized
            response = PrepareRotation.Unauthorized
        }
        assertEquals(RotationResult.Rejected, rotation(journal, transport).rotate("old"))
        assertEquals("candidate", journal.candidate)
    }

    @Test fun `disconnect during commit cannot resurrect the credential`() {
        val journal = Journal()
        val transport = Transport(journal).apply { clearBeforeCommit = true }
        assertEquals(RotationResult.Deferred, rotation(journal, transport).rotate("old"))
        assertEquals("", journal.current)
        assertNull(journal.candidate)
    }

    @Test fun `local promotion failure retains the candidate for retry`() {
        val journal = Journal().apply { failPromote = true }
        assertEquals(RotationResult.Deferred, rotation(journal, Transport(journal)).rotate("old"))
        assertEquals("old", journal.current)
        assertEquals("candidate", journal.candidate)
    }

    @Test fun `pending ambiguity blocks retirement even across repeated current rejection`() {
        var now = 0L
        val gate = CredentialRecoveryGate(RejectedCredentialTracker(clock = { now }))
        repeat(6) {
            assertEquals(RecoveryDecision.Retry, gate.decide(StartupAuthorization.Denied, true, RotationResult.Deferred))
            now += 30_000
        }
        assertEquals(RecoveryDecision.Retry, gate.decide(StartupAuthorization.Denied, true, RotationResult.Rejected))
        now += 30_000
        assertEquals(RecoveryDecision.Retry, gate.decide(StartupAuthorization.Denied, true, RotationResult.Rejected))
        now += 30_000
        assertEquals(RecoveryDecision.Retire, gate.decide(StartupAuthorization.Denied, true, RotationResult.Rejected))
    }

    @Test fun `successful current authentication resets retirement even if pending remains`() {
        var now = 0L
        val gate = CredentialRecoveryGate(RejectedCredentialTracker(clock = { now }))
        repeat(2) {
            assertEquals(RecoveryDecision.Retry, gate.decide(StartupAuthorization.Denied, true, RotationResult.Rejected))
            now += 30_000
        }
        assertEquals(RecoveryDecision.Activate, gate.decide(StartupAuthorization.Accepted, true, RotationResult.Deferred))
        assertEquals(RecoveryDecision.Retry, gate.decide(StartupAuthorization.Denied, false, RotationResult.Unchanged))
    }

    @Test fun `connection failure resets explicit rejection streak`() {
        var now = 0L
        val gate = CredentialRecoveryGate(RejectedCredentialTracker(clock = { now }))
        repeat(2) {
            assertEquals(RecoveryDecision.Retry, gate.decide(StartupAuthorization.Denied, true, RotationResult.Rejected))
            now += 30_000
        }
        assertEquals(RecoveryDecision.Retry, gate.decide(StartupAuthorization.Unavailable, true, RotationResult.Rejected))
        assertEquals(RecoveryDecision.Retry, gate.decide(StartupAuthorization.Denied, true, RotationResult.Rejected))
    }

    @Test fun `disconnect revokes current without attempting pending when successful`() {
        val attempted = mutableListOf<String>()
        assertTrue(DisconnectCredentials("old", "candidate").revoke { attempted += it })
        assertEquals(listOf("old"), attempted)
    }

    @Test fun `disconnect resolves a lost server commit with the durable candidate`() {
        val attempted = mutableListOf<String>()
        assertTrue(DisconnectCredentials("old", "candidate").revoke {
            attempted += it
            if (it == "old") error("synthetic stale credential")
        })
        assertEquals(listOf("old", "candidate"), attempted)
    }

    @Test fun `failed disconnect never claims remote removal`() {
        assertEquals(false, DisconnectCredentials("old", "candidate").revoke { error("offline") })
        assertEquals("DisconnectCredentials", DisconnectCredentials("old", "candidate").toString())
    }
}
