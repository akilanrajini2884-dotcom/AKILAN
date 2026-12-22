package com.akilan.musicworld.plugin

import android.Manifest
import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.akilan.musicworld.audio.MusicPlaybackService
import com.akilan.musicworld.overlay.FloatingMiniPlayerService
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.google.common.util.concurrent.ListenableFuture
import java.util.UUID

@CapacitorPlugin(
    name = "NativeAudio",
    permissions = [
        Permission(
            alias = "notifications",
            strings = [Manifest.permission.POST_NOTIFICATIONS]
        )
    ]
)
class NativeAudioPlugin : Plugin() {

    private var controllerFuture: ListenableFuture<MediaController>? = null
    private var mediaController: MediaController? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private var pendingPermCall: PluginCall? = null

    private val progressRunnable = object : Runnable {
        override fun run() {
            val ctrl = mediaController
            if (ctrl != null && ctrl.isPlaying) {
                emitPlaybackState(ctrl)
                mainHandler.postDelayed(this, 500L)
            }
        }
    }

    private val playerListener = object : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            isActivelyPlaying = isPlaying
            mediaController?.let { emitPlaybackState(it) }
            mainHandler.removeCallbacks(progressRunnable)
            if (isPlaying) mainHandler.post(progressRunnable)
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            mediaController?.let {
                isActivelyPlaying = it.isPlaying
                emitPlaybackState(it)
            }
        }

        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            val payload = JSObject().apply {
                put("id", mediaItem?.mediaId ?: "")
                put("title", mediaItem?.mediaMetadata?.title?.toString() ?: "")
                put("artist", mediaItem?.mediaMetadata?.artist?.toString() ?: "")
            }
            notifyListeners("trackChanged", payload)
            mediaController?.let { emitPlaybackState(it) }
        }

        override fun onPlayerError(error: PlaybackException) {
            isActivelyPlaying = false
            val payload = JSObject().apply {
                put("message", error.message ?: "Could not play this audio track.")
                put("trackId", mediaController?.currentMediaItem?.mediaId ?: "")
            }
            notifyListeners("playbackError", payload)
            mediaController?.let { emitPlaybackState(it) }
        }
    }

    private fun isPlayableAudioUri(raw: String): Boolean {
        return raw.startsWith("https://") || raw.startsWith("content://")
    }

    override fun load() {
        super.load()
        connectController()
    }

    private fun connectController(onConnected: ((MediaController) -> Unit)? = null) {
        val existing = mediaController
        if (existing != null) {
            onConnected?.invoke(existing)
            return
        }
        val sessionToken = SessionToken(context, ComponentName(context, MusicPlaybackService::class.java))
        val future = MediaController.Builder(context, sessionToken).buildAsync()
        controllerFuture = future
        future.addListener(
            {
                try {
                    val controller = future.get()
                    mediaController = controller
                    controller.addListener(playerListener)
                    isActivelyPlaying = controller.isPlaying
                    onConnected?.invoke(controller)
                } catch (_: Exception) {
                }
            },
            ContextCompat.getMainExecutor(context)
        )
    }

    private fun emitPlaybackState(controller: MediaController) {
        val payload = JSObject().apply {
            put("isPlaying", controller.isPlaying)
            put("positionMs", controller.currentPosition.coerceAtLeast(0L))
            put("durationMs", controller.duration.coerceAtLeast(0L))
            put("trackId", controller.currentMediaItem?.mediaId ?: "")
        }
        notifyListeners("playbackStateChanged", payload)
    }

    @PluginMethod
    fun loadQueue(call: PluginCall) {
        val tracks = call.getArray("tracks")
        if (tracks == null || tracks.length() == 0) {
            call.reject("tracks array is required.")
            return
        }
        val startIndex = (call.getInt("startIndex") ?: 0).coerceAtLeast(0)
        val items = mutableListOf<MediaItem>()

        for (i in 0 until tracks.length()) {
            val obj = tracks.optJSONObject(i) ?: continue
            val streamUrl = obj.optString("streamUrl", "").trim()
            if (!isPlayableAudioUri(streamUrl)) continue

            val artUrl = obj.optString("artworkUrl", "").trim()
            val metadataBuilder = MediaMetadata.Builder()
                .setTitle(obj.optString("title", "Akilan Music World"))
                .setArtist(obj.optString("artist", "Akilan Music World"))
                .setAlbumTitle(obj.optString("album", "Akilan Music World"))
            if (artUrl.startsWith("https://")) {
                metadataBuilder.setArtworkUri(Uri.parse(artUrl))
            }

            items.add(
                MediaItem.Builder()
                    .setMediaId(obj.optString("id", "track-$i"))
                    .setUri(Uri.parse(streamUrl))
                    .setMediaMetadata(metadataBuilder.build())
                    .build()
            )
        }

        if (items.isEmpty()) {
            call.reject("No valid HTTPS audio URLs or local content URIs found in queue.")
            return
        }

        mainHandler.post {
            connectController { controller ->
                val safeIndex = startIndex.coerceIn(0, items.lastIndex)
                controller.setMediaItems(items, safeIndex, 0L)
                controller.prepare()
                call.resolve(JSObject().put("count", items.size))
            }
        }
    }

    @PluginMethod
    fun play(call: PluginCall) {
        mainHandler.post {
            connectController { controller ->
                controller.play()
                isActivelyPlaying = true
                call.resolve()
            }
        }
    }

    @PluginMethod
    fun pause(call: PluginCall) {
        mainHandler.post {
            connectController { controller ->
                controller.pause()
                isActivelyPlaying = false
                call.resolve()
            }
        }
    }

    @PluginMethod
    fun next(call: PluginCall) {
        mainHandler.post {
            connectController { controller ->
                controller.seekToNext()
                call.resolve()
            }
        }
    }

    @PluginMethod
    fun previous(call: PluginCall) {
        mainHandler.post {
            connectController { controller ->
                controller.seekToPrevious()
                call.resolve()
            }
        }
    }

    @PluginMethod
    fun seekTo(call: PluginCall) {
        val positionMs = (call.getLong("positionMs") ?: 0L).coerceAtLeast(0L)
        mainHandler.post {
            connectController { controller ->
                controller.seekTo(positionMs)
                call.resolve()
            }
        }
    }

    @PluginMethod
    fun getPlaybackState(call: PluginCall) {
        mainHandler.post {
            connectController { controller ->
                val ret = JSObject().apply {
                    put("isPlaying", controller.isPlaying)
                    put("positionMs", controller.currentPosition.coerceAtLeast(0L))
                    put("durationMs", controller.duration.coerceAtLeast(0L))
                    put("trackId", controller.currentMediaItem?.mediaId ?: "")
                }
                call.resolve(ret)
            }
        }
    }

    private fun buildPermissionStatus(): JSObject {
        val notifGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getPermissionState("notifications") == PermissionState.GRANTED
        } else {
            true
        }
        val overlayGranted = Settings.canDrawOverlays(context)
        return JSObject().apply {
            put("notifications", notifGranted)
            put("overlay", overlayGranted)
        }
    }

    @PluginMethod
    override fun checkPermissions(call: PluginCall) {
        call.resolve(buildPermissionStatus())
    }

    @PluginMethod
    override fun requestPermissions(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            getPermissionState("notifications") != PermissionState.GRANTED
        ) {
            pendingPermCall = call
            requestPermissionForAlias("notifications", call, "onNotificationsPermissionResult")
            return
        }
        maybeOpenOverlaySettings(call)
    }

    @PermissionCallback
    private fun onNotificationsPermissionResult(call: PluginCall) {
        pendingPermCall = null
        maybeOpenOverlaySettings(call)
    }

    private fun maybeOpenOverlaySettings(call: PluginCall) {
        if (!Settings.canDrawOverlays(context)) {
            val intent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:${context.packageName}")
            ).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            try {
                context.startActivity(intent)
            } catch (_: Exception) {
            }
        }
        call.resolve(buildPermissionStatus())
    }

    @PluginMethod
    fun showMiniPlayer(call: PluginCall) {
        val shown = showOverlayIfPermitted(context)
        call.resolve(JSObject().put("shown", shown))
    }

    @PluginMethod
    fun hideMiniPlayer(call: PluginCall) {
        hideOverlay(context)
        call.resolve()
    }

    private fun cleanDisplayTitle(fileName: String): String {
        val cleaned = fileName
            .replace(Regex("\\.[^.]+$"), "")
            .replace(Regex("[_.-]+"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
        return cleaned.ifEmpty { "Untitled audio" }
    }

    private fun resolveDisplayName(uri: Uri): String {
        try {
            context.contentResolver.query(
                uri,
                arrayOf(OpenableColumns.DISPLAY_NAME),
                null,
                null,
                null
            )?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (idx >= 0) {
                        val name = cursor.getString(idx)
                        if (!name.isNullOrBlank()) return name
                    }
                }
            }
        } catch (_: Exception) {
        }
        return uri.lastPathSegment?.substringAfterLast('/') ?: "audio-track.mp3"
    }

    private fun buildImportedTrackJson(uri: Uri): JSObject {
        try {
            context.contentResolver.takePersistableUriPermission(
                uri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION
            )
        } catch (_: SecurityException) {
        } catch (_: Exception) {
        }

        val fileName = resolveDisplayName(uri)
        var title = cleanDisplayTitle(fileName)
        var artist = ""
        var album = ""
        var durationSec = 0.0

        val retriever = MediaMetadataRetriever()
        try {
            retriever.setDataSource(context, uri)
            val metaTitle = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE)?.trim()
            val metaArtist = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST)?.trim()
            val metaAlbum = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM)?.trim()
            val metaDur = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
            if (!metaTitle.isNullOrEmpty()) title = metaTitle
            if (!metaArtist.isNullOrEmpty()) artist = metaArtist
            if (!metaAlbum.isNullOrEmpty()) album = metaAlbum
            if (metaDur != null && metaDur > 0L) durationSec = metaDur / 1000.0
        } catch (_: Exception) {
        } finally {
            try {
                retriever.release()
            } catch (_: Exception) {
            }
        }

        val localId = "native-${UUID.randomUUID()}"
        return JSObject().apply {
            put("id", "local-$localId")
            put("localId", localId)
            put("source", "local")
            put("title", title)
            put("artist", artist)
            put("album", album)
            put("artwork", "")
            put("duration", durationSec)
            put("streamUrl", uri.toString())
            put("fileName", fileName)
            put("kind", "full")
            put("persisted", true)
            put("isNativeUri", true)
            put("createdAt", System.currentTimeMillis())
        }
    }

    @PluginMethod
    fun importLocalAudio(call: PluginCall) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "audio/*"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION or
                    Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
            )
        }
        try {
            startActivityForResult(call, intent, "onImportLocalAudioResult")
        } catch (e: Exception) {
            call.reject(e.message ?: "Could not open Android audio picker.")
        }
    }

    @ActivityCallback
    private fun onImportLocalAudioResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val data = result.data
        if (result.resultCode != Activity.RESULT_OK || data == null) {
            call.resolve(JSObject().put("tracks", JSArray()).put("canceled", true))
            return
        }

        val uris = mutableListOf<Uri>()
        val clip = data.clipData
        if (clip != null && clip.itemCount > 0) {
            for (i in 0 until clip.itemCount) {
                clip.getItemAt(i)?.uri?.let { uris.add(it) }
            }
        } else {
            data.data?.let { uris.add(it) }
        }

        val tracksArray = JSArray()
        for (uri in uris) {
            if (uri.scheme == "content") {
                tracksArray.put(buildImportedTrackJson(uri))
            }
        }
        call.resolve(JSObject().put("tracks", tracksArray).put("canceled", false))
    }

    @PluginMethod
    fun releaseLocalAudioPermission(call: PluginCall) {
        val rawUri = call.getString("uri", "")?.trim() ?: ""
        if (rawUri.startsWith("content://")) {
            try {
                context.contentResolver.releasePersistableUriPermission(
                    Uri.parse(rawUri),
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                )
            } catch (_: Exception) {
            }
        }
        call.resolve()
    }

    override fun handleOnDestroy() {
        mainHandler.removeCallbacks(progressRunnable)
        mediaController?.removeListener(playerListener)
        mediaController = null
        controllerFuture?.let { MediaController.releaseFuture(it) }
        controllerFuture = null
        pendingPermCall = null
        super.handleOnDestroy()
    }

    companion object {
        @Volatile
        var isActivelyPlaying: Boolean = false

        @JvmStatic
        fun showOverlayIfPermitted(context: Context): Boolean {
            if (!Settings.canDrawOverlays(context)) return false
            val intent = Intent(context, FloatingMiniPlayerService::class.java)
            return try {
                context.startService(intent)
                true
            } catch (_: Exception) {
                false
            }
        }

        @JvmStatic
        fun hideOverlay(context: Context) {
            try {
                context.stopService(Intent(context, FloatingMiniPlayerService::class.java))
            } catch (_: Exception) {
            }
        }

        @JvmStatic
        fun onAppMovedToBackground(context: Context) {
            if (isActivelyPlaying && Settings.canDrawOverlays(context)) {
                showOverlayIfPermitted(context)
            }
        }

        @JvmStatic
        fun onAppResumed(context: Context) {
            hideOverlay(context)
        }
    }
}
