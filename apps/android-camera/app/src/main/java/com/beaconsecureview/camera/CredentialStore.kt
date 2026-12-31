package com.beaconsecureview.camera

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class CredentialStore(private val context: Context) : DeviceCredentialRepository, RotationJournal {
    private val preferences =
        context.getSharedPreferences("beacon_device_credentials", Context.MODE_PRIVATE)

    private data class Encrypted(val ciphertext: String, val iv: String)

    private fun encrypt(value: String, associatedData: ByteArray? = null): Encrypted {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key())
        if (associatedData != null) cipher.updateAAD(associatedData)
        val ciphertext = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
        return Encrypted(
            Base64.encodeToString(ciphertext, Base64.NO_WRAP),
            Base64.encodeToString(cipher.iv, Base64.NO_WRAP),
        )
    }

    private fun decrypt(ciphertextKey: String, ivKey: String, associatedData: ByteArray? = null): String? {
        val ciphertext = preferences.getString(ciphertextKey, null) ?: return null
        val iv = preferences.getString(ivKey, null) ?: return null
        return runCatching {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)))
            if (associatedData != null) cipher.updateAAD(associatedData)
            String(cipher.doFinal(Base64.decode(ciphertext, Base64.NO_WRAP)), Charsets.UTF_8)
        }.onFailure {
            Log.w("BeaconCredentials", "event=credential_read_failed class=${it::class.java.simpleName}")
        }.getOrNull()
    }

    private fun pendingContext(current: String): ByteArray =
        "beacon-pending-rotation-v2:".toByteArray(Charsets.UTF_8) +
            MessageDigest.getInstance("SHA-256").digest(current.toByteArray(Charsets.UTF_8))

    override fun save(credential: String) {
        synchronized(storageLock) {
            val encrypted = encrypt(credential)
            check(preferences.edit()
                .putString(CIPHERTEXT, encrypted.ciphertext)
                .putString(IV, encrypted.iv)
                .remove(PENDING_CIPHERTEXT)
                .remove(PENDING_IV)
                .commit()) { "Could not persist device credential" }
        }
    }

    override fun read(): String? = synchronized(storageLock) { decrypt(CIPHERTEXT, IV) }

    override fun pending(current: String): String? = synchronized(storageLock) {
        if (decrypt(CIPHERTEXT, IV) != current) null
        else decrypt(PENDING_CIPHERTEXT, PENDING_IV, pendingContext(current))
    }

    /** A missing/corrupt pending record must not be overwritten if it might
     * represent a committed server credential whose response was lost. */
    override fun persist(current: String, candidate: String): Boolean = synchronized(storageLock) {
        if (decrypt(CIPHERTEXT, IV) != current) return@synchronized false
        if (preferences.contains(PENDING_CIPHERTEXT) || preferences.contains(PENDING_IV)) {
            return@synchronized pending(current) == candidate
        }
        runCatching {
            val encrypted = encrypt(candidate, pendingContext(current))
            preferences.edit()
                .putString(PENDING_CIPHERTEXT, encrypted.ciphertext)
                .putString(PENDING_IV, encrypted.iv)
                .commit()
        }.getOrDefault(false)
    }

    // One synchronous atomic preference transaction changes current and
    // removes pending. The compare prevents a stale worker from resurrecting
    // an explicitly disconnected or re-paired device.
    override fun promote(current: String, candidate: String): Boolean = synchronized(storageLock) {
        if (pending(current) != candidate) return@synchronized false
        runCatching {
            val encrypted = encrypt(candidate)
            preferences.edit()
                .putString(CIPHERTEXT, encrypted.ciphertext)
                .putString(IV, encrypted.iv)
                .remove(PENDING_CIPHERTEXT)
                .remove(PENDING_IV)
                .commit()
        }.getOrDefault(false)
    }

    override fun discard(current: String, candidate: String): Boolean = synchronized(storageLock) {
        if (pending(current) != candidate) return@synchronized false
        preferences.edit().remove(PENDING_CIPHERTEXT).remove(PENDING_IV).commit()
    }

    fun hasPendingRotation(): Boolean = synchronized(storageLock) {
        preferences.contains(PENDING_CIPHERTEXT) || preferences.contains(PENDING_IV)
    }

    fun takeForDisconnect(): DisconnectCredentials = synchronized(storageLock) {
        val current = decrypt(CIPHERTEXT, IV)
        val pending = current?.let { decrypt(PENDING_CIPHERTEXT, PENDING_IV, pendingContext(it)) }
        check(preferences.edit().clear().commit()) { "Could not clear device credential" }
        EventLabelConsent(context).enabled = false
        DisconnectCredentials(current, pending)
    }

    fun clearIfCurrent(expected: String): Boolean = synchronized(storageLock) {
        if (decrypt(CIPHERTEXT, IV) != expected) return@synchronized false
        val cleared = preferences.edit().clear().commit()
        if (cleared) EventLabelConsent(context).enabled = false
        cleared
    }

    override fun clear() {
        EventLabelConsent(context).enabled = false
        synchronized(storageLock) {
            if (!preferences.edit().clear().commit()) {
                Log.w("BeaconCredentials", "event=credential_clear_failed")
            }
        }
    }

    private fun key(): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keyStore.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            .apply {
                init(
                    KeyGenParameterSpec.Builder(
                        KEY_ALIAS,
                        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
                    )
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .build(),
                )
            }
            .generateKey()
    }

    private companion object {
        val storageLock = Any()
        const val PENDING_CIPHERTEXT = "pending_ciphertext_v2"
        const val PENDING_IV = "pending_iv_v2"
        const val KEY_ALIAS = "beacon_device_credential"
        const val CIPHERTEXT = "ciphertext"
        const val IV = "iv"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
    }
}
