package com.akilan.musicworld.overlay

import android.annotation.SuppressLint
import android.app.Service
import android.content.ComponentName
import android.content.Intent
import android.graphics.PixelFormat
import android.os.IBinder
import android.provider.Settings
import android.view.Gravity
import android.view.LayoutInflater
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import coil.load
import coil.transform.RoundedCornersTransformation
import com.akilan.musicworld.MainActivity
import com.akilan.musicworld.R
import com.akilan.musicworld.audio.MusicPlaybackService
import com.google.common.util.concurrent.ListenableFuture
import kotlin.math.abs

/**
 * Floating draggable Coral-Orange & Crisp White mini-player overlay.
 * Syncs live track metadata, artwork, and play state from MusicPlaybackService
 * via Media3 MediaController.
 */
class FloatingMiniPlayerService : Service() {

    private var windowManager: WindowManager? = null
    private var overlayView: View? = null
    private var layoutParams: WindowManager.LayoutParams? = null

    private var controllerFuture: ListenableFuture<MediaController>? = null
    private var mediaController: MediaController? = null

    private var titleView: TextView? = null
    private var artistView: TextView? = null
    private var artworkView: ImageView? = null
    private var playBtn: ImageButton? = null

    private val playerListener = object : Player.Listener {
        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            syncFromController()
        }

        override fun onMediaMetadataChanged(mediaMetadata: MediaMetadata) {
            syncFromController()
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            syncFromController()
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            syncFromController()
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        if (!Settings.canDrawOverlays(this)) {
            stopSelf()
            return
        }
        setupOverlayWindow()
        connectMediaController()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!Settings.canDrawOverlays(this)) {
            stopSelf()
            return START_NOT_STICKY
        }
        syncFromController()
        return START_NOT_STICKY
    }

    @SuppressLint("InflateParams", "ClickableViewAccessibility")
    private fun setupOverlayWindow() {
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
        val inflater = LayoutInflater.from(this)
        val view = inflater.inflate(R.layout.floating_mini_player, null)

        val density = resources.displayMetrics.density
        val widthPx = (resources.displayMetrics.widthPixels - (24 * density).toInt())
            .coerceAtMost((360 * density).toInt())

        val params = WindowManager.LayoutParams(
            widthPx,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
            x = 0
            y = (56 * density).toInt()
        }

        titleView = view.findViewById(R.id.floating_title)
        artistView = view.findViewById(R.id.floating_artist)
        artworkView = view.findViewById(R.id.floating_artwork)
        playBtn = view.findViewById(R.id.floating_play_btn)

        view.findViewById<ImageButton>(R.id.floating_prev_btn).setOnClickListener {
            mediaController?.seekToPrevious()
        }
        playBtn?.setOnClickListener {
            val ctrl = mediaController ?: return@setOnClickListener
            if (ctrl.isPlaying) ctrl.pause() else ctrl.play()
        }
        view.findViewById<ImageButton>(R.id.floating_next_btn).setOnClickListener {
            mediaController?.seekToNext()
        }
        view.findViewById<ImageButton>(R.id.floating_close_btn).setOnClickListener {
            // Dismiss overlay only — background music keeps playing.
            stopSelf()
        }

        val openArea = view.findViewById<View>(R.id.floating_open_app_area)
        var initialX = 0
        var initialY = 0
        var initialTouchX = 0f
        var initialTouchY = 0f
        var isDragging = false

        val dragTouchListener = View.OnTouchListener { _, event ->
            val lp = layoutParams ?: return@OnTouchListener false
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    initialX = lp.x
                    initialY = lp.y
                    initialTouchX = event.rawX
                    initialTouchY = event.rawY
                    isDragging = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (event.rawX - initialTouchX).toInt()
                    val dy = (event.rawY - initialTouchY).toInt()
                    if (abs(dx) > 10 || abs(dy) > 10) {
                        isDragging = true
                        lp.x = initialX + dx
                        lp.y = (initialY + dy).coerceAtLeast(0)
                        try {
                            windowManager?.updateViewLayout(view, lp)
                        } catch (_: IllegalArgumentException) {
                        }
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!isDragging) {
                        openMainActivity()
                    }
                    true
                }
                else -> false
            }
        }
        openArea.setOnTouchListener(dragTouchListener)

        overlayView = view
        layoutParams = params
        try {
            windowManager?.addView(view, params)
        } catch (_: Exception) {
            overlayView = null
            stopSelf()
        }
    }

    private fun openMainActivity() {
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_SINGLE_TOP or
                Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        startActivity(intent)
    }

    private fun connectMediaController() {
        val sessionToken = SessionToken(this, ComponentName(this, MusicPlaybackService::class.java))
        val future = MediaController.Builder(this, sessionToken).buildAsync()
        controllerFuture = future
        future.addListener(
            {
                try {
                    val controller = future.get()
                    mediaController = controller
                    controller.addListener(playerListener)
                    syncFromController()
                } catch (_: Exception) {
                }
            },
            ContextCompat.getMainExecutor(this)
        )
    }

    private fun syncFromController() {
        val ctrl = mediaController ?: return
        val metadata = ctrl.mediaMetadata
        val title = metadata.title?.toString()?.takeIf { it.isNotBlank() } ?: "Akilan Music World"
        val artist = metadata.artist?.toString()?.takeIf { it.isNotBlank() } ?: "Playing in background"
        titleView?.text = title
        artistView?.text = artist

        val iconRes = if (ctrl.isPlaying) R.drawable.ic_media_pause else R.drawable.ic_media_play
        playBtn?.setImageResource(iconRes)

        val artUri = metadata.artworkUri
        if (artUri != null) {
            artworkView?.load(artUri) {
                crossfade(true)
                placeholder(R.mipmap.ic_launcher_round)
                error(R.mipmap.ic_launcher_round)
                transformations(RoundedCornersTransformation(18f))
            }
        } else {
            artworkView?.setImageResource(R.mipmap.ic_launcher_round)
        }
    }

    override fun onDestroy() {
        mediaController?.removeListener(playerListener)
        mediaController = null
        controllerFuture?.let { MediaController.releaseFuture(it) }
        controllerFuture = null

        overlayView?.let { view ->
            try {
                windowManager?.removeView(view)
            } catch (_: Exception) {
            }
        }
        overlayView = null
        layoutParams = null
        windowManager = null
        super.onDestroy()
    }
}
