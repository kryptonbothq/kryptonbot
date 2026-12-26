// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
package com.krypton.notifications

import android.os.Bundle

/** What the app reads when a status notification is tapped or muted. */
internal fun notificationExtras(run: RunRecord) = Bundle().apply {
  if (run.status == "completed") putString(KryptonNotificationService.EXTRA_RUN_ID, run.runId)
  putString("krypton.spaceId", run.spaceId)
  putString("krypton.botId", run.botId)
  putString("krypton.threadId", run.threadId)
  // Muting keeps what asks the owner to act; the app reads this to tell them apart.
  putString(
    "kind",
    when (run.status) {
      "failed" -> "failure"
      "waiting_input" -> "help"
      "waiting_takeover" -> "takeover"
      else -> "completion"
    },
  )
  run.groupId?.takeIf(String::isNotBlank)?.let { putString("krypton.groupId", it) }
}
