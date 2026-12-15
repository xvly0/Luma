package com.vela.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Intent
import android.content.pm.ActivityInfo
import android.graphics.Bitmap
import android.graphics.Color
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.MediaStore
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import com.cineapp.services.DomainResolver
import com.google.firebase.messaging.FirebaseMessaging
import org.json.JSONObject
import java.io.File

class MainActivity : AppCompatActivity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var assetLoader: WebViewAssetLoader
    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private var filePathCallback: ValueCallback<Array<Uri>>? = null

    private var lastSafeTopDp = 0
    private var lastSafeBottomDp = 0
    private var isCustomFullscreen = false
    @Volatile
    private var preferredFullscreenOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
    @Volatile
    private var pendingSocialActionJson: String = ""

    private val notificationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            val js = "window.dispatchEvent(new CustomEvent('luma-notif-permission',{detail:${if (granted) "true" else "false"}}));"
            webView.post { webView.evaluateJavascript(js, null) }
        }

    private val filePickerLauncher =
        registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
            val cb = filePathCallback
            filePathCallback = null
            cb?.onReceiveValue(if (uri != null) arrayOf(uri) else null)
        }

    private val imagePickerLauncher =
        registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri: Uri? ->
            val cb = filePathCallback
            filePathCallback = null
            cb?.onReceiveValue(if (uri != null) arrayOf(uri) else null)
        }

    private val installPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
            val updater = VelaUpdater.getInstance(this)
            if (updater.canInstall()) {
                updater.installAsync()
            }
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }
        val insetsCtrl = WindowCompat.getInsetsController(window, window.decorView)
        insetsCtrl.isAppearanceLightStatusBars = false
        insetsCtrl.isAppearanceLightNavigationBars = false

        assetLoader = WebViewAssetLoader.Builder()
            .setDomain(LumaApiInterceptor.APP_HOST)
            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#090A0D"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#090A0D"))
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            overScrollMode = View.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
        }

        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.allowFileAccess = false
        settings.allowContentAccess = true
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        settings.cacheMode = WebSettings.LOAD_DEFAULT
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = true
        settings.setSupportZoom(false)
        settings.builtInZoomControls = false
        settings.displayZoomControls = false

        webView.addJavascriptInterface(VelaAndroidBridge(), "VelaAndroid")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val req = request ?: return null
                val url = req.url ?: return null
                val host = url.host.orEmpty()
                if (host != LumaApiInterceptor.APP_HOST) {
                    if (url.scheme == "https" && DomainResolver.shouldProxyViaDoh(host)) {
                        return LumaApiInterceptor.proxyMediaViaDoh(req)
                    }
                    return null
                }

                val path = url.path.orEmpty()
                if (path.startsWith("/api/")) {
                    return LumaApiInterceptor.handle(applicationContext, req)
                }

                val assetSubPath = if (path.isEmpty() || path == "/") "/index.html" else path
                val direct = assetLoader.shouldInterceptRequest(
                    Uri.parse("${LumaApiInterceptor.APP_ORIGIN}/web$assetSubPath")
                )
                if (direct != null) return direct

                return assetLoader.shouldInterceptRequest(
                    Uri.parse("${LumaApiInterceptor.APP_ORIGIN}/web/index.html")
                )
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val url = request?.url ?: return false
                if (url.host == LumaApiInterceptor.APP_HOST) {
                    return false
                }
                return try {
                    startActivity(Intent(Intent.ACTION_VIEW, url))
                    true
                } catch (_: Exception) {
                    false
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                injectSafeAreaCss()
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun getDefaultVideoPoster(): Bitmap {
                return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
            }

            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                if (view == null) return
                if (customView != null) {
                    callback?.onCustomViewHidden()
                    return
                }
                customView = view
                customViewCallback = callback
                isCustomFullscreen = true

                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                rootContainer.addView(
                    view,
                    FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT
                    )
                )
                webView.visibility = View.INVISIBLE
                setSystemBarsHidden(true)
                requestedOrientation = preferredFullscreenOrientation
                injectSafeAreaCss()
            }

            override fun onHideCustomView() {
                exitCustomFullscreen()
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                this@MainActivity.filePathCallback = filePathCallback
                val wantsImage = fileChooserParams?.acceptTypes?.any {
                    it.startsWith("image/", ignoreCase = true)
                } == true
                return try {
                    if (wantsImage) {
                        try {
                            imagePickerLauncher.launch(
                                PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                            )
                        } catch (_: Exception) {
                            filePickerLauncher.launch(arrayOf("image/*"))
                        }
                    } else {
                        filePickerLauncher.launch(arrayOf("application/json", "*/*"))
                    }
                    true
                } catch (_: Exception) {
                    this@MainActivity.filePathCallback = null
                    false
                }
            }
        }

        rootContainer.addView(webView)
        setContentView(rootContainer)

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { _, insets ->
            val sys = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val density = resources.displayMetrics.density.coerceAtLeast(1f)
            lastSafeTopDp = Math.round(sys.top / density)
            lastSafeBottomDp = if (ime.bottom > 0) 0 else Math.round(sys.bottom / density)
            injectSafeAreaCss()
            insets
        }

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (isCustomFullscreen) {
                        exitCustomFullscreen()
                        return
                    }
                    webView.evaluateJavascript(
                        "(function(){ return typeof window.__lumaHandleBack === 'function' && window.__lumaHandleBack() === true; })()"
                    ) { result ->
                        if (result == "true") return@evaluateJavascript
                        if (webView.canGoBack()) {
                            webView.goBack()
                        } else {
                            isEnabled = false
                            onBackPressedDispatcher.onBackPressed()
                            isEnabled = true
                        }
                    }
                }
            }
        )

        webView.loadUrl(buildInitialUrl(intent))
        captureSocialIntent(intent, dispatchNow = false)

        LumaNotifications.ensureChannel(this)
        LumaNotifications.onNewTokenCallback = { tok ->
            dispatchFcmTokenToWeb(tok)
        }
        try {
            FirebaseMessaging.getInstance().token.addOnSuccessListener { tok ->
                if (!tok.isNullOrBlank()) {
                    LumaNotifications.saveToken(applicationContext, tok)
                }
            }
        } catch (_: Exception) {
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !LumaNotifications.hasPermission(this)) {
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    override fun onResume() {
        super.onResume()
        LumaNotifications.isAppInForeground = true
    }

    override fun onPause() {
        LumaNotifications.isAppInForeground = false
        super.onPause()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        captureSocialIntent(intent, dispatchNow = true)
        val party = extractPartyCodeFromIntent(intent)
        if (!party.isNullOrBlank()) {
            webView.loadUrl("${LumaApiInterceptor.APP_ORIGIN}/?party=$party")
        }
    }

    private fun dispatchFcmTokenToWeb(token: String) {
        if (token.isBlank()) return
        val quoted = JSONObject.quote(token)
        val js = "window.dispatchEvent(new CustomEvent('luma-fcm-token',{detail:$quoted}));"
        webView.post {
            try {
                webView.evaluateJavascript(js, null)
            } catch (_: Exception) {
            }
        }
    }

    private fun captureSocialIntent(intent: Intent?, dispatchNow: Boolean) {
        if (intent == null) return
        val kind = intent.getStringExtra(LumaNotifications.EXTRA_KIND).orEmpty()
        val roomCode = intent.getStringExtra(LumaNotifications.EXTRA_ROOM_CODE).orEmpty()
        if (kind.isBlank() && roomCode.isBlank()) return
        intent.removeExtra(LumaNotifications.EXTRA_KIND)
        intent.removeExtra(LumaNotifications.EXTRA_ROOM_CODE)
        val payload = JSONObject().apply {
            put("kind", kind)
            put("roomCode", roomCode)
        }.toString()
        if (dispatchNow) {
            val js = "window.dispatchEvent(new CustomEvent('luma-native-action',{detail:$payload}));"
            webView.post {
                try {
                    webView.evaluateJavascript(js, null)
                } catch (_: Exception) {
                }
            }
        } else {
            pendingSocialActionJson = payload
        }
    }

    private fun buildInitialUrl(intent: Intent?): String {
        val party = extractPartyCodeFromIntent(intent)
        return if (!party.isNullOrBlank()) {
            "${LumaApiInterceptor.APP_ORIGIN}/?party=$party"
        } else {
            "${LumaApiInterceptor.APP_ORIGIN}/"
        }
    }

    private fun extractPartyCodeFromIntent(intent: Intent?): String? {
        val data = intent?.data ?: return null
        return data.getQueryParameter("party")
    }

    private fun exitCustomFullscreen() {
        val cv = customView ?: return
        rootContainer.removeView(cv)
        customView = null
        isCustomFullscreen = false
        webView.visibility = View.VISIBLE
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setSystemBarsHidden(false)
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        try {
            customViewCallback?.onCustomViewHidden()
        } catch (_: Exception) {
        }
        customViewCallback = null
        injectSafeAreaCss()
    }

    private fun setSystemBarsHidden(hidden: Boolean) {
        val ctrl = WindowCompat.getInsetsController(window, window.decorView)
        if (hidden) {
            ctrl.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            ctrl.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            ctrl.show(WindowInsetsCompat.Type.systemBars())
        }
    }

    private fun injectSafeAreaCss() {
        val top = if (isCustomFullscreen) 0 else lastSafeTopDp
        val bottom = if (isCustomFullscreen) 0 else lastSafeBottomDp
        val js =
            "document.documentElement.style.setProperty('--safe-top','${top}px');" +
                "document.documentElement.style.setProperty('--safe-bottom','${bottom}px');"
        webView.post {
            webView.evaluateJavascript(js, null)
        }
    }

    override fun onDestroy() {
        LumaNotifications.onNewTokenCallback = null
        LumaNotifications.isAppInForeground = false
        webView.destroy()
        super.onDestroy()
    }

    inner class VelaAndroidBridge {
        @JavascriptInterface
        fun setFullscreenOrientation(mode: String) {
            preferredFullscreenOrientation = when (mode) {
                "right" -> ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE
                "sensor" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                else -> ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
            }
            if (isCustomFullscreen) {
                runOnUiThread {
                    requestedOrientation = preferredFullscreenOrientation
                }
            }
        }

        @JavascriptInterface
        fun saveBackupJson(filename: String, content: String): Boolean {
            return try {
                val safeName = filename.replace(Regex("[^A-Za-z0-9._-]"), "_")
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val values = ContentValues().apply {
                        put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                        put(MediaStore.Downloads.MIME_TYPE, "application/json")
                        put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                    }
                    val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                        ?: return false
                    contentResolver.openOutputStream(uri)?.use { out ->
                        out.write(content.toByteArray(Charsets.UTF_8))
                    } ?: return false
                    true
                } else {
                    @Suppress("DEPRECATION")
                    val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                    dir.mkdirs()
                    File(dir, safeName).writeText(content, Charsets.UTF_8)
                    true
                }
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun requestInstallPermission(): Boolean {
            return try {
                val updater = VelaUpdater.getInstance(this@MainActivity)
                runOnUiThread {
                    installPermissionLauncher.launch(updater.permissionIntent())
                }
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun shareText(title: String, text: String): Boolean {
            return try {
                runOnUiThread {
                    val sendIntent = Intent(Intent.ACTION_SEND).apply {
                        type = "text/plain"
                        putExtra(Intent.EXTRA_SUBJECT, title)
                        putExtra(Intent.EXTRA_TEXT, text)
                    }
                    startActivity(Intent.createChooser(sendIntent, title))
                }
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun getFcmToken(): String {
            return LumaNotifications.getSavedToken(applicationContext)
        }

        @JavascriptInterface
        fun hasNotificationPermission(): Boolean {
            return LumaNotifications.hasPermission(applicationContext)
        }

        @JavascriptInterface
        fun requestNotificationPermission(): Boolean {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
            if (LumaNotifications.hasPermission(applicationContext)) return true
            runOnUiThread {
                try {
                    notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                } catch (_: Exception) {
                }
            }
            return true
        }

        @JavascriptInterface
        fun consumePendingAction(): String {
            val out = pendingSocialActionJson
            pendingSocialActionJson = ""
            return out
        }

        @JavascriptInterface
        fun hapticTick() {
            runOnUiThread {
                var didVibrate = false
                try {
                    val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        (getSystemService(VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
                    } else {
                        @Suppress("DEPRECATION")
                        getSystemService(VIBRATOR_SERVICE) as? Vibrator
                    }
                    if (vibrator != null && vibrator.hasVibrator()) {
                        val amp = if (vibrator.hasAmplitudeControl()) 220 else VibrationEffect.DEFAULT_AMPLITUDE
                        val effect = VibrationEffect.createOneShot(24L, amp)
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            val attrs = VibrationAttributes.Builder()
                                .setUsage(VibrationAttributes.USAGE_MEDIA)
                                .build()
                            vibrator.vibrate(effect, attrs)
                        } else {
                            @Suppress("DEPRECATION")
                            val audioAttrs = AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_MEDIA)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                .build()
                            @Suppress("DEPRECATION")
                            vibrator.vibrate(effect, audioAttrs)
                        }
                        didVibrate = true
                    }
                } catch (_: Exception) {
                }
                if (!didVibrate) {
                    try {
                        val targetView = customView ?: webView
                        @Suppress("DEPRECATION")
                        targetView.performHapticFeedback(
                            HapticFeedbackConstants.LONG_PRESS,
                            HapticFeedbackConstants.FLAG_IGNORE_VIEW_SETTING or
                                HapticFeedbackConstants.FLAG_IGNORE_GLOBAL_SETTING
                        )
                    } catch (_: Exception) {
                    }
                }
            }
        }
    }
}
