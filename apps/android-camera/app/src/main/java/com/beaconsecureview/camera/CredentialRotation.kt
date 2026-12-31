package com.beaconsecureview.camera

/** The candidate is written durably before any rotation request. */
internal interface RotationJournal {
    fun pending(current: String): String?
    fun persist(current: String, candidate: String): Boolean
    fun promote(current: String, candidate: String): Boolean
    fun discard(current: String, candidate: String): Boolean
}

internal enum class PrepareRotation {
    Prepared, NotDue, Conflict, Unauthorized, Unsupported, Retry,
}

internal enum class CommitRotation {
    Committed, Unauthorized, Unsupported, Retry,
}

internal interface RotationTransport {
    fun prepare(current: String, candidate: String): PrepareRotation
    fun commit(candidate: String): CommitRotation
}

internal sealed interface RotationResult {
    class Changed(val credential: String) : RotationResult {
        override fun toString() = "Changed"
    }
    data object Unchanged : RotationResult
    data object Deferred : RotationResult
    data object Rejected : RotationResult
}

/**
 * A crash or lost response after server commit is recoverable from the same
 * encrypted candidate, which is tried first on every subsequent attempt.
 * Transient errors never erase either credential. No legacy downgrade.
 */
internal class CredentialRotationCoordinator(
    private val journal: RotationJournal,
    private val transport: RotationTransport,
    private val newCandidate: () -> String,
) {
    fun rotate(current: String): RotationResult {
        val pending = journal.pending(current)
        val candidate = pending ?: newCandidate()
        if (pending == null && !journal.persist(current, candidate)) return RotationResult.Deferred

        // A previous prepare or commit may have succeeded despite a lost reply.
        if (pending != null) {
            when (runCatching { transport.commit(candidate) }.getOrDefault(CommitRotation.Retry)) {
                CommitRotation.Committed -> return promote(current, candidate)
                CommitRotation.Retry, CommitRotation.Unsupported -> return RotationResult.Deferred
                CommitRotation.Unauthorized -> Unit
            }
        }

        return when (runCatching { transport.prepare(current, candidate) }.getOrDefault(PrepareRotation.Retry)) {
            PrepareRotation.Prepared ->
                when (runCatching { transport.commit(candidate) }.getOrDefault(CommitRotation.Retry)) {
                    CommitRotation.Committed -> promote(current, candidate)
                    else -> RotationResult.Deferred
                }
            PrepareRotation.NotDue ->
                if (journal.discard(current, candidate)) RotationResult.Unchanged else RotationResult.Deferred
            PrepareRotation.Unauthorized -> RotationResult.Rejected
            // A freshly created, unprepared candidate may be disposed of if this
            // is an older server. The old current bearer still works; no legacy rotate.
            PrepareRotation.Unsupported ->
                if (pending == null && journal.discard(current, candidate)) RotationResult.Unchanged
                else RotationResult.Deferred
            PrepareRotation.Conflict, PrepareRotation.Retry -> RotationResult.Deferred
        }
    }

    private fun promote(current: String, candidate: String): RotationResult =
        if (journal.promote(current, candidate)) RotationResult.Changed(candidate) else RotationResult.Deferred
}
