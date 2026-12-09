package com.krypton.filedrop

import android.app.Activity
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Parcelable
import android.provider.OpenableColumns
import android.view.DragEvent
import android.view.View
import android.view.ViewTreeObserver
import android.view.inputmethod.InputContentInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import androidx.core.view.ContentInfoCompat
import androidx.core.view.OnReceiveContentListener
import androidx.core.view.ViewCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.UUID
import java.util.concurrent.Executors

class KryptonFileDropModule : Module() {
  private val mainHandler = Handler(Looper.getMainLooper())
  private var attached: Activity? = null
  private data class Limits(val enabled: Boolean, val maxBytes: Long, val maxFiles: Int)
  @Volatile private var limits = Limits(false, 0, 0)
  private val worker = Executors.newSingleThreadExecutor()
  private var handledDrop = false

  private val dragListener = View.OnDragListener { _, event -> onDrag(event) }
  private val focusListener = ViewTreeObserver.OnGlobalFocusChangeListener { _, focused ->
    (focused as? EditText)?.let { offerImages(it) }
  }
  private val imageReceiver = OnReceiveContentListener { _, payload -> onReceiveContent(payload) }

  override fun definition() = ModuleDefinition {
    Name("KryptonFileDrop")

    Events("onFilesDropped", "onDropStarted")

    Function("setDropTarget") { enabled: Boolean, maxBytes: Double, maxFiles: Int ->
      limits = Limits(
        enabled && maxBytes.isFinite() && maxBytes > 0,
        maxBytes.toLong().coerceIn(0, Long.MAX_VALUE - 1),
        maxFiles.coerceAtLeast(0),
      )
    }
    AsyncFunction("release") { uri: String ->
      val context = appContext.reactContext
      if (context != null) runCatching {
        val root = File(context.cacheDir, "dropped").canonicalFile
        val parsed = Uri.parse(uri)
        if (parsed.scheme == "file") {
          val target = File(parsed.path ?: "").canonicalFile
          if (target.path.startsWith(root.path + File.separator) && target.isFile) {
            target.delete()
            target.parentFile?.takeIf { it != root }?.delete()
          }
        }
      }
      Unit
    }
    OnCreate {
      // Outbox previews live under outbox/, and composer previews are data URIs.
      // Queue the sweep before any copies so it cannot delete a new drop.
      val context = appContext.reactContext
      worker.execute {
        if (context != null) runCatching { File(context.cacheDir, "dropped").deleteRecursively() }
      }
      mainHandler.post { attach() }
    }
    OnActivityEntersForeground { attach() }
    OnActivityDestroys { detach() }
    OnDestroy {
      limits = Limits(false, 0, 0)
      mainHandler.post { detach() }
      worker.shutdown()
    }
  }

  private fun attach() {
    val activity = appContext.currentActivity ?: return
    if (activity === attached) return
    detach()
    attached = activity
    val decor = activity.window?.decorView
    decor?.setOnDragListener(dragListener)
    decor?.viewTreeObserver?.addOnGlobalFocusChangeListener(focusListener)
    (activity.currentFocus as? EditText)?.let { offerImages(it) }
  }

  private fun detach() {
    val decor = attached?.window?.decorView
    decor?.setOnDragListener(null)
    decor?.viewTreeObserver?.takeIf { it.isAlive }?.removeOnGlobalFocusChangeListener(focusListener)
    attached = null
  }

  private fun onDrag(event: DragEvent): Boolean {
    return when (event.action) {
      DragEvent.ACTION_DRAG_STARTED -> {
        handledDrop = false
        limits.enabled && limits.maxFiles > 0 && (event.clipDescription?.mimeTypeCount ?: 0) > 0
      }
      DragEvent.ACTION_DROP -> drop(event)
      else -> true
    }
  }

  private fun drop(event: DragEvent): Boolean {
    val bounds = limits
    if (!bounds.enabled || bounds.maxFiles == 0 || handledDrop) return false
    handledDrop = true
    val activity = attached ?: return false
    val clip = event.clipData ?: return false
    // Cross-app files must use granted content URIs, never app-private file paths.
    val uris = (0 until minOf(clip.itemCount, bounds.maxFiles)).mapNotNull {
      clip.getItemAt(it).uri?.takeIf { uri -> uri.scheme == "content" }
    }
    if (uris.isEmpty()) return false
    val permissions = try {
      activity.requestDragAndDropPermissions(event)
    } catch (_: SecurityException) {
      null
    } ?: return false
    // Bound metadata work as well as the names included in the notice.
    val reportEnd = minOf(clip.itemCount.toLong(), bounds.maxFiles.toLong() + 6).toInt()
    val skippedUris = (bounds.maxFiles until reportEnd).mapNotNull {
      clip.getItemAt(it).uri?.takeIf { uri -> uri.scheme == "content" }
    }
    copyAndReport(activity, uris, skippedUris, bounds) { runCatching { permissions.release() } }
    return true
  }

  /**
   * Stages content URIs into the cache and reports them through the same events as a drop.
   * Runs [release] (the sender's temporary URI grant) once copying is over.
   */
  private fun copyAndReport(
    activity: Activity,
    uris: List<Uri>,
    skippedUris: List<Uri>,
    bounds: Limits,
    release: () -> Unit,
  ) {
    sendEvent("onDropStarted", emptyMap<String, Any>())
    worker.execute {
      val directory = File(activity.cacheDir, "dropped/${UUID.randomUUID()}")
      val payload = try {
        val files = uris.mapNotNull { copyToCache(activity, it, directory, bounds.maxBytes) }
        val skipped = skippedUris.map { metadata(activity, it).name }
        mapOf("files" to files, "skipped" to skipped)
      } catch (_: Exception) {
        directory.deleteRecursively()
        mapOf("files" to emptyList<Any>())
      } finally {
        release()
        directory.delete() // Remove empty directories after failed/oversized drops.
      }
      sendEvent("onFilesDropped", payload)
    }
  }

  // Lists image types on the composer so Gboard/Samsung Keyboard offer the
  // clipboard/screenshot chip, and routes it, long-press > Paste and the
  // keyboard's commitContent here. Text stays with the default handler.
  private fun offerImages(view: EditText) {
    if (nativeId(view) != COMPOSER_NATIVE_ID) return
    if (ViewCompat.getOnReceiveContentMimeTypes(view)?.contains(IMAGE_MIME) == true) return
    ViewCompat.setOnReceiveContentListener(view, arrayOf(IMAGE_MIME), imageReceiver)
    // The keyboard only re-reads EditorInfo when the input connection restarts.
    runCatching {
      view.context.getSystemService(InputMethodManager::class.java)?.restartInput(view)
    }
  }

  private fun nativeId(view: View): String? {
    val id = view.resources.getIdentifier("view_tag_native_id", "id", view.context.packageName)
    return if (id == 0) null else view.getTag(id) as? String
  }

  private fun onReceiveContent(payload: ContentInfoCompat): ContentInfoCompat? {
    val bounds = limits
    val activity = attached
    // partition returns android.util.Pair, which has no componentN: read first/second.
    val split = payload.partition { it.uri?.scheme == "content" }
    val images = split.first
    val rest = split.second
    if (images == null) return payload
    // Attachments off: drop the image instead of letting it become a content:// string.
    if (!bounds.enabled || bounds.maxFiles == 0 || activity == null) return rest
    val uris = (0 until images.clip.itemCount).mapNotNull { images.clip.getItemAt(it).uri }
    // A keyboard's commitContent grant lives on this object: hold it until the copy ends.
    val grant = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N_MR1) {
      @Suppress("DEPRECATION")
      payload.extras?.getParcelable<Parcelable>(EXTRA_INPUT_CONTENT_INFO) as? InputContentInfo
    } else null
    copyAndReport(activity, uris.take(bounds.maxFiles), uris.drop(bounds.maxFiles).take(6), bounds) {
      if (grant != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N_MR1) runCatching { grant.releasePermission() }
    }
    return rest
  }

  private data class Metadata(val name: String, val size: Long)

  private fun metadata(activity: Activity, uri: Uri): Metadata {
    var name: String? = null
    var size = -1L
    runCatching {
      activity.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) {
          val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
          val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
          if (nameIndex >= 0 && !cursor.isNull(nameIndex)) name = cursor.getString(nameIndex)
          if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) size = cursor.getLong(sizeIndex)
        }
      }
    }
    return Metadata(safeName(name), size)
  }

  private fun safeName(name: String?): String {
    val cleaned = name.orEmpty().replace("/", "").replace("\\", "").take(120)
    return cleaned.takeIf {
      it.isNotBlank() && it != "." && it != ".." && it.none { char -> Character.isISOControl(char) }
    } ?: "file"
  }

  private fun copyToCache(activity: Activity, uri: Uri, directory: File, maxBytes: Long): Map<String, Any>? {
    var target: File? = null
    return try {
      val resolver = activity.contentResolver
      // A clipboard URI pointing at our own providers would stage a private app file.
      val owner = uri.authority?.let { activity.packageManager.resolveContentProvider(it, 0)?.packageName }
      if (owner == activity.packageName) return null
      val info = metadata(activity, uri)
      val metadata = mapOf<String, Any>(
        "name" to info.name,
        "mimeType" to (resolver.getType(uri) ?: "application/octet-stream"),
      )
      if (info.size > maxBytes) return metadata + mapOf("size" to info.size.toDouble())
      directory.mkdirs()
      val destination = File(directory, UUID.randomUUID().toString())
      target = destination
      var bytes = 0L
      val input = resolver.openInputStream(uri) ?: return null
      input.use { source ->
        destination.outputStream().use { sink ->
          val buffer = ByteArray(8192)
          while (true) {
            val count = source.read(buffer, 0, minOf(buffer.size.toLong(), maxBytes - bytes + 1).toInt())
            if (count < 0) break
            bytes += count
            if (bytes > maxBytes) break
            sink.write(buffer, 0, count)
          }
        }
      }
      if (bytes > maxBytes) {
        destination.delete()
        metadata + mapOf("size" to bytes.toDouble())
      } else {
        metadata + mapOf("uri" to Uri.fromFile(destination).toString(), "size" to bytes.toDouble())
      }
    } catch (_: Exception) {
      target?.delete()
      null
    }
  }

  private companion object {
    const val COMPOSER_NATIVE_ID = "krypton-composer-input"
    const val IMAGE_MIME = "image/*"
    // InputConnectionCompat's key for the keyboard's InputContentInfo in ContentInfoCompat extras.
    const val EXTRA_INPUT_CONTENT_INFO = "androidx.core.view.extra.INPUT_CONTENT_INFO"
  }
}
