package com.beaconsecureview.camera

import android.content.Context

/** Only an explicit choice on the visible host enables household metadata. */
internal class EventLabelConsent(context: Context) {
    private val preferences = context.getSharedPreferences("camera_motion_labels", Context.MODE_PRIVATE)

    var enabled: Boolean
        get() = preferences.getBoolean("share_categories", false)
        set(value) {
            preferences.edit().putBoolean("share_categories", value).apply()
        }
}

internal val eventLabels = listOf("person", "car", "bicycle", "dog", "cat")

/** Whole-image detection cannot respect ignored motion cells. No inference
 * unless a report is already due and the entire frame is eligible. */
internal fun motionCategories(
    optedIn: Boolean,
    settings: MotionSettings,
    analyze: () -> List<SmartDetection>?,
): List<String> {
    if (!optedIn || !settings.enabled || settings.ignoredZones.isNotEmpty()) return emptyList()
    val found = runCatching { analyze() }.getOrNull() ?: return emptyList()
    return eventLabels.filter { label ->
        found.any { it.label == label && it.confidence in 0.65f..1f }
    }
}
