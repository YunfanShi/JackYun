package top.jackyun.android

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.text.InputType
import android.util.Base64
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.Executors

/**
 * JackYun Android — Flagship Full-Portal Native Shell (macOS Desktop Parity).
 *
 * - Exact Obsidian & Alabaster visual parity with macOS Desktop (dynamic system bar theme sync,
 *   branded Obsidian splash overlay, bundled macOS responsive CSS fallback, algorithmic darkening).
 * - Multi-device adaptation across compact phones, punch-hole/notch phones, foldables,
 *   portrait/landscape tablets, and split-screen multi-window with zero WebView reload.
 * - Full-screen video playback (onShowCustomView/onHideCustomView) with immersive system bars.
 * - App Shortcuts (jackyun://open/cue|tasks|ai and jackyun://mac-hub).
 * - Full Bidirectional Android <-> macOS Desktop interop:
 *   1) Native blob:/data: export interception saved to Downloads/JackYun/ via MediaStore
 *   2) Direct LAN LocalDrop push & inbox pull with macOS Desktop (port 45818 + 6-digit PIN)
 *   3) System Share Sheet (FileProvider) & incoming ACTION_SEND share target
 *   4) In-app GitHub Release update checker & 1-tap APK download
 */
class MainActivity : AppCompatActivity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var progressBar: ProgressBar
    private lateinit var splashOverlay: FrameLayout

    private var customVideoView: View? = null
    private var customVideoCallback: WebChromeClient.CustomViewCallback? = null

    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCameraUri: Uri? = null
    private var lastBackPressedMs: Long = 0L
    private var keepAwakeEnabled: Boolean = false
    private var splashDismissed: Boolean = false
    private var activeThemeName: String = "dark"

    private var safeTopPx: Int = 0
    private var safeBottomPx: Int = 0
    private var safeLeftPx: Int = 0
    private var safeRightPx: Int = 0
    private var imeBottomPx: Int = 0

    private val ioExecutor = Executors.newFixedThreadPool(3)
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var nsdManager: NsdManager? = null
    private var nsdDiscoveryListener: NsdManager.DiscoveryListener? = null
    private val discoveredLanHosts = linkedMapOf<String, String>() // serviceName -> "http://ip:port"

    private val prefs by lazy {
        getSharedPreferences("jackyun_android_prefs", Context.MODE_PRIVATE)
    }

    private val defaultPortalUrl: String by lazy {
        Uri.Builder()
            .scheme("https")
            .authority(PORTAL_HOST)
            .appendPath("dashboard")
            .build()
            .toString()
    }

    private val offlineFallbackUrl: String by lazy {
        Uri.Builder()
            .scheme("https")
            .authority(ASSET_HOST)
            .appendPath("assets")
            .appendPath("www")
            .appendPath("offline.html")
            .build()
            .toString()
    }

    private val githubLatestReleaseApiUrl: String by lazy {
        Uri.Builder()
            .scheme("https")
            .authority("api.github.com")
            .appendPath("repos")
            .appendPath("YunfanShi")
            .appendPath("JackYun")
            .appendPath("releases")
            .appendPath("latest")
            .build()
            .toString()
    }

    private val bundledDesignCss: String by lazy {
        try {
            assets.open("www/macos-mobile-design.css").bufferedReader().use { it.readText() }
        } catch (_: Exception) {
            ""
        }
    }

    private val encodedDesignCss: String by lazy {
        if (bundledDesignCss.isEmpty()) ""
        else Base64.encodeToString(bundledDesignCss.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
    }

    private val filePickerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback ?: return@registerForActivityResult
        val uris: Array<Uri>? = if (result.resultCode == RESULT_OK) {
            val data = result.data
            when {
                data?.clipData != null -> {
                    val count = data.clipData!!.itemCount
                    Array(count) { i -> data.clipData!!.getItemAt(i).uri }
                }
                data?.data != null -> arrayOf(data.data!!)
                pendingCameraUri != null -> arrayOf(pendingCameraUri!!)
                else -> null
            }
        } else {
            null
        }
        pendingCameraUri = null
        callback.onReceiveValue(uris)
        filePathCallback = null
    }

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { _ -> }

    companion object {
        private const val PORTAL_HOST = "jackyun.top"
        private const val ASSET_HOST = "appassets.androidplatform.net"
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_MAC_LAN_URL = "mac_lan_url"
        private const val KEY_MAC_LAN_PIN = "mac_lan_pin"
        private const val KEY_KEEP_AWAKE = "keep_awake"
        private const val CHANNEL_ID = "jackyun_focus_channel"
        private const val OBSIDIAN_BG = "#09090D"
        private const val GRAY_BG = "#14161D"
        private const val LIGHT_BG = "#F1F4FA"
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        applySystemBarTheme("dark")
        createNotificationChannel()
        requestRuntimePermissionsIfNeeded()

        keepAwakeEnabled = prefs.getBoolean(KEY_KEEP_AWAKE, false)
        if (keepAwakeEnabled) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor(OBSIDIAN_BG))
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor(OBSIDIAN_BG))
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            overScrollMode = View.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
        }

        progressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
            visibility = View.GONE
        }

        splashOverlay = buildObsidianSplashOverlay()

        rootContainer.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        rootContainer.addView(
            progressBar,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                dpToPx(2),
                Gravity.TOP
            )
        )
        rootContainer.addView(
            splashOverlay,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, insets ->
            val sysBars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val density = resources.displayMetrics.density.coerceAtLeast(1f)

            safeTopPx = (sysBars.top / density).toInt()
            safeBottomPx = (sysBars.bottom / density).toInt()
            safeLeftPx = (sysBars.left / density).toInt()
            safeRightPx = (sysBars.right / density).toInt()
            imeBottomPx = (ime.bottom / density).toInt()

            if (customVideoView != null) {
                view.setPadding(0, 0, 0, 0)
            } else {
                val bottomPad = maxOf(sysBars.bottom, ime.bottom)
                view.setPadding(sysBars.left, sysBars.top, sysBars.right, bottomPad)
            }
            pushDeviceLayoutToWeb()
            insets
        }

        setContentView(rootContainer)

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        configureCookies()
        configureWebView(assetLoader)
        configureDownloads()
        configureBackNavigation()

        registerNetworkRecoveryCallback()
        rootContainer.postDelayed({ dismissSplashOverlay() }, 3500L)

        val initialUrl = resolveLaunchUrl(intent)
        loadPortalUrl(initialUrl)
        handleShortcutActions(intent)
        handleIncomingShareIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val uri = intent.data
        if (uri != null) {
            if (uri.scheme == "jackyun") {
                if (uri.host == "mac-hub") {
                    showMacConnectHubDialog()
                    return
                }
                val target = resolveLaunchUrl(intent)
                loadPortalUrl(target)
                return
            }
            val raw = uri.toString()
            if (isValidHttpUrl(raw)) {
                loadPortalUrl(raw)
            }
        }
        handleIncomingShareIntent(intent)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        pushDeviceLayoutToWeb()
    }

    override fun onResume() {
        super.onResume()
        startLanHostDiscovery()
    }

    override fun onPause() {
        super.onPause()
        stopLanHostDiscovery()
        CookieManager.getInstance().flush()
    }

    @Suppress("DEPRECATION")
    private fun startLanHostDiscovery() {
        if (nsdDiscoveryListener != null) return
        try {
            val mgr = (getSystemService(Context.NSD_SERVICE) as? NsdManager) ?: return
            nsdManager = mgr
            val listener = object : NsdManager.DiscoveryListener {
                override fun onDiscoveryStarted(regType: String) {}
                override fun onDiscoveryStopped(serviceType: String) {}
                override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
                    stopLanHostDiscovery()
                }
                override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {
                    nsdDiscoveryListener = null
                }
                override fun onServiceLost(serviceInfo: NsdServiceInfo) {
                    synchronized(discoveredLanHosts) {
                        discoveredLanHosts.remove(serviceInfo.serviceName)
                    }
                }
                override fun onServiceFound(serviceInfo: NsdServiceInfo) {
                    if (!serviceInfo.serviceType.contains("_jackyun._tcp")) return
                    try {
                        mgr.resolveService(serviceInfo, object : NsdManager.ResolveListener {
                            override fun onResolveFailed(info: NsdServiceInfo, errorCode: Int) {}
                            override fun onServiceResolved(info: NsdServiceInfo) {
                                val hostAddr = info.host?.hostAddress ?: return
                                val hostPort = info.port
                                if (hostPort <= 0) return
                                val url = "http://$hostAddr:$hostPort"
                                val isNew: Boolean
                                synchronized(discoveredLanHosts) {
                                    isNew = !discoveredLanHosts.containsKey(info.serviceName)
                                    discoveredLanHosts[info.serviceName] = url
                                }
                                if (isNew) {
                                    runOnUiThread {
                                        Toast.makeText(
                                            this@MainActivity,
                                            "发现局域网主机：${info.serviceName}（Mac 互联中心可一键直连）",
                                            Toast.LENGTH_SHORT
                                        ).show()
                                    }
                                }
                            }
                        })
                    } catch (_: Exception) {}
                }
            }
            nsdDiscoveryListener = listener
            mgr.discoverServices("_jackyun._tcp.", NsdManager.PROTOCOL_DNS_SD, listener)
            probeHotspotLanHosts()
        } catch (_: Exception) {}
    }

    /**
     * Active fast-probe fallback for Personal Hotspots (iPhone 172.20.10.x, Android 192.168.43.x,
     * Mac Internet Sharing 192.168.2.1) and campus Wi-Fi networks where mDNS/Bonjour is blocked.
     */
    private fun probeHotspotLanHosts(onDone: (() -> Unit)? = null) {
        ioExecutor.execute {
            val candidates = linkedSetOf<String>()
            val savedMac = prefs.getString(KEY_MAC_LAN_URL, "").orEmpty().trim()
            if (savedMac.isNotEmpty()) {
                val hostOnly = savedMac.removePrefix("http://").removePrefix("https://").substringBefore("/").substringBefore(":")
                if (hostOnly.isNotBlank()) candidates.add("http://$hostOnly:45820")
            }
            val savedServer = prefs.getString(KEY_SERVER_URL, "").orEmpty().trim()
            if (savedServer.contains(":45820")) {
                val base = savedServer.substringBefore("/dashboard").substringBefore("/m").trimEnd('/')
                if (base.startsWith("http://")) candidates.add(base)
            }
            // Mac Internet Sharing gateway + common Personal Hotspot subnets
            candidates.add("http://192.168.2.1:45820")
            for (i in 1..6) {
                candidates.add("http://172.20.10.$i:45820")
                candidates.add("http://192.168.43.$i:45820")
                candidates.add("http://192.168.137.$i:45820")
            }
            for (baseUrl in candidates) {
                try {
                    val conn = (URL("$baseUrl/__lan_ping").openConnection() as HttpURLConnection).apply {
                        requestMethod = "GET"
                        connectTimeout = 650
                        readTimeout = 650
                    }
                    if (conn.responseCode == 200) {
                        val body = conn.inputStream.bufferedReader().use { it.readText() }
                        val json = JSONObject(body)
                        if (json.optBoolean("ok", false)) {
                            val name = json.optString("hostName", "Mac 主机")
                            synchronized(discoveredLanHosts) {
                                discoveredLanHosts["$name (热点/直连)"] = baseUrl
                            }
                        }
                    }
                    conn.disconnect()
                } catch (_: Exception) {}
            }
            if (onDone != null) {
                runOnUiThread { onDone() }
            }
        }
    }

    private fun stopLanHostDiscovery() {
        val listener = nsdDiscoveryListener ?: return
        nsdDiscoveryListener = null
        try {
            nsdManager?.stopServiceDiscovery(listener)
        } catch (_: Exception) {}
    }

    override fun onDestroy() {
        super.onDestroy()
        networkCallback?.let { cb ->
            try {
                val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
                cm.unregisterNetworkCallback(cb)
            } catch (_: Exception) {}
        }
        ioExecutor.shutdownNow()
    }

    private fun registerNetworkRecoveryCallback() {
        try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val cb = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    val configured = prefs.getString(KEY_SERVER_URL, "").orEmpty()
                    val isLanConfigured = configured.contains(":45820")
                    if (isLanConfigured) {
                        // Wi-Fi <-> Personal Hotspot switch: re-probe Mac LAN IP and auto-reconnect
                        probeHotspotLanHosts {
                            val current = webView.url.orEmpty()
                            if (current.startsWith(offlineFallbackUrl)) {
                                val found = synchronized(discoveredLanHosts) { discoveredLanHosts.values.firstOrNull() }
                                val landing = "/dashboard"
                                if (found != null) {
                                    prefs.edit().putString(KEY_SERVER_URL, "$found$landing").apply()
                                    loadPortalUrl("$found$landing")
                                } else {
                                    loadPortalUrl(resolveTargetUrl())
                                }
                            }
                        }
                    } else {
                        runOnUiThread {
                            val current = webView.url.orEmpty()
                            if (current.startsWith(offlineFallbackUrl)) {
                                loadPortalUrl(resolveTargetUrl())
                            }
                        }
                    }
                }
            }
            cm.registerDefaultNetworkCallback(cb)
            networkCallback = cb
        } catch (_: Exception) {}
    }

    private fun resolveLaunchUrl(intent: Intent?): String {
        val uri = intent?.data
        if (uri != null) {
            if (uri.scheme == "jackyun" && uri.host == "open") {
                val seg = uri.pathSegments.firstOrNull()?.trim().orEmpty()
                if (seg.isNotEmpty() && Regex("^[a-zA-Z0-9_-]{1,32}$").matches(seg)) {
                    val base = resolveTargetUrl().trimEnd('/')
                    val baseUri = Uri.parse(base)
                    return baseUri.buildUpon().path("/$seg").build().toString()
                }
            }
            val raw = uri.toString()
            if (isValidHttpUrl(raw)) return raw
        }
        return resolveTargetUrl()
    }

    private fun handleShortcutActions(intent: Intent?) {
        val uri = intent?.data ?: return
        if (uri.scheme == "jackyun" && uri.host == "mac-hub") {
            rootContainer.postDelayed({ showMacConnectHubDialog() }, 350L)
        }
    }

    private fun buildObsidianSplashOverlay(): FrameLayout {
        val overlay = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor(OBSIDIAN_BG))
        }
        val stack = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
        }
        val logo = ImageView(this).apply {
            setImageResource(R.mipmap.ic_launcher)
            layoutParams = LinearLayout.LayoutParams(dpToPx(76), dpToPx(76)).apply {
                bottomMargin = dpToPx(16)
            }
        }
        val title = TextView(this).apply {
            text = "JackYun"
            setTextColor(Color.parseColor("#F5F5F7"))
            textSize = 22f
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            gravity = Gravity.CENTER
        }
        val subtitle = TextView(this).apply {
            text = "Obsidian Study Workspace · v${BuildConfig.VERSION_NAME}"
            setTextColor(Color.parseColor("#8E92A4"))
            textSize = 12f
            gravity = Gravity.CENTER
            setPadding(0, dpToPx(6), 0, 0)
        }
        stack.addView(logo)
        stack.addView(title)
        stack.addView(subtitle)
        overlay.addView(
            stack,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER
            )
        )
        return overlay
    }

    private fun dismissSplashOverlay() {
        if (splashDismissed) return
        splashDismissed = true
        runOnUiThread {
            splashOverlay.animate()
                .alpha(0f)
                .setDuration(240L)
                .withEndAction { splashOverlay.visibility = View.GONE }
                .start()
        }
    }

    private fun applySystemBarTheme(themeName: String) {
        runOnUiThread {
            val normalized = themeName.lowercase().trim()
            activeThemeName = normalized
            val isLight = normalized == "light"
            val bgHex = when (normalized) {
                "light" -> LIGHT_BG
                "gray" -> GRAY_BG
                else -> OBSIDIAN_BG
            }
            val colorInt = Color.parseColor(bgHex)
            window.statusBarColor = colorInt
            window.navigationBarColor = colorInt
            if (::rootContainer.isInitialized) rootContainer.setBackgroundColor(colorInt)
            if (::webView.isInitialized) webView.setBackgroundColor(colorInt)

            val controller = WindowInsetsControllerCompat(window, window.decorView)
            controller.isAppearanceLightStatusBars = isLight
            controller.isAppearanceLightNavigationBars = isLight
        }
    }

    private fun currentDeviceClass(): String {
        val cfg = resources.configuration
        val widthDp = cfg.screenWidthDp
        val smallestDp = cfg.smallestScreenWidthDp
        return when {
            smallestDp >= 600 || widthDp >= 900 -> "tablet"
            widthDp >= 600 -> "foldable"
            widthDp <= 380 -> "phone-compact"
            else -> "phone"
        }
    }

    private fun currentOrientationName(): String {
        return if (resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE) {
            "landscape"
        } else {
            "portrait"
        }
    }

    private fun pushDeviceLayoutToWeb() {
        if (!::webView.isInitialized) return
        val deviceClass = currentDeviceClass()
        val orientation = currentOrientationName()
        val widthDp = resources.configuration.screenWidthDp
        val heightDp = resources.configuration.screenHeightDp
        val js = """
            (function() {
              try {
                var root = document.documentElement;
                root.setAttribute('data-jy-platform', 'android');
                root.setAttribute('data-jy-device', '$deviceClass');
                root.setAttribute('data-jy-orientation', '$orientation');
                root.style.setProperty('--jy-safe-top', '${safeTopPx}px');
                root.style.setProperty('--jy-safe-bottom', '${safeBottomPx}px');
                root.style.setProperty('--jy-safe-left', '${safeLeftPx}px');
                root.style.setProperty('--jy-safe-right', '${safeRightPx}px');
                root.style.setProperty('--jy-ime-height', '${imeBottomPx}px');
                window.__JACKYUN_ANDROID__ = {
                  platform: 'android',
                  architecture: 'portal-shell',
                  version: '${BuildConfig.VERSION_NAME}',
                  versionCode: ${BuildConfig.VERSION_CODE},
                  deviceClass: '$deviceClass',
                  orientation: '$orientation',
                  widthDp: $widthDp,
                  heightDp: $heightDp
                };
                window.dispatchEvent(new CustomEvent('jackyun:android-layout', { detail: window.__JACKYUN_ANDROID__ }));
              } catch (e) {}
            })();
        """.trimIndent()
        runOnUiThread {
            webView.evaluateJavascript(js, null)
        }
    }

    private fun configureCookies() {
        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView(assetLoader: WebViewAssetLoader) {
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = true
            allowContentAccess = true
            javaScriptCanOpenWindowsAutomatically = true
            setSupportMultipleWindows(false)
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = false
            displayZoomControls = false
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            cacheMode = if (isNetworkAvailable()) {
                WebSettings.LOAD_DEFAULT
            } else {
                WebSettings.LOAD_CACHE_ELSE_NETWORK
            }
            userAgentString = "$userAgentString JackYunAndroid/${BuildConfig.VERSION_NAME} Device/${currentDeviceClass()}"
        }

        if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
            WebSettingsCompat.setAlgorithmicDarkeningAllowed(webView.settings, true)
        }

        webView.addJavascriptInterface(JackYunBridge(), "JackYunAndroid")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val uri = request.url ?: return false
                val scheme = uri.scheme?.lowercase().orEmpty()
                if (scheme != "http" && scheme != "https") {
                    return openExternalIntent(uri)
                }
                if (shouldStayInApp(uri.host.orEmpty())) {
                    return false
                }
                return openExternalIntent(uri)
            }

            override fun onPageCommitVisible(view: WebView, url: String?) {
                super.onPageCommitVisible(view, url)
                dismissSplashOverlay()
            }

            override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                progressBar.visibility = View.GONE
                dismissSplashOverlay()
                CookieManager.getInstance().flush()
                if (url != null && !url.startsWith(offlineFallbackUrl)) {
                    injectMacOsParityAndBridges(view)
                }
            }

            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: WebResourceError
            ) {
                super.onReceivedError(view, request, error)
                if (!request.isForMainFrame) return
                val failingUrl = request.url?.toString().orEmpty()
                if (failingUrl.startsWith(offlineFallbackUrl)) return
                runOnUiThread {
                    progressBar.visibility = View.GONE
                    dismissSplashOverlay()
                    webView.loadUrl(offlineFallbackUrl)
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView, newProgress: Int) {
                super.onProgressChanged(view, newProgress)
                if (newProgress in 1..99) {
                    progressBar.visibility = View.VISIBLE
                    progressBar.progress = newProgress
                } else {
                    progressBar.visibility = View.GONE
                }
            }

            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                if (view == null) return
                if (customVideoView != null) {
                    callback?.onCustomViewHidden()
                    return
                }
                customVideoView = view
                customVideoCallback = callback
                val controller = WindowInsetsControllerCompat(window, window.decorView)
                controller.hide(WindowInsetsCompat.Type.systemBars())
                controller.systemBarsBehavior =
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                rootContainer.setPadding(0, 0, 0, 0)
                rootContainer.addView(
                    view,
                    FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                )
            }

            override fun onHideCustomView() {
                exitCustomVideoFullscreen()
            }

            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    val grants = request.resources
                    val needsCamera = grants.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                    val needsAudio = grants.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                    val missing = mutableListOf<String>()
                    if (needsCamera && ContextCompat.checkSelfPermission(
                            this@MainActivity,
                            Manifest.permission.CAMERA
                        ) != PackageManager.PERMISSION_GRANTED
                    ) {
                        missing.add(Manifest.permission.CAMERA)
                    }
                    if (needsAudio && ContextCompat.checkSelfPermission(
                            this@MainActivity,
                            Manifest.permission.RECORD_AUDIO
                        ) != PackageManager.PERMISSION_GRANTED
                    ) {
                        missing.add(Manifest.permission.RECORD_AUDIO)
                    }
                    if (missing.isNotEmpty()) {
                        permissionLauncher.launch(missing.toTypedArray())
                    }
                    request.grant(grants)
                }
            }

            override fun onShowFileChooser(
                webView: WebView,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams
            ): Boolean {
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                this@MainActivity.filePathCallback = filePathCallback
                pendingCameraUri = null
                return try {
                    val acceptsImage = fileChooserParams.acceptTypes.any { it.contains("image", ignoreCase = true) }
                    val wantsCapture = fileChooserParams.isCaptureEnabled
                    val contentIntent = fileChooserParams.createIntent().apply {
                        if (fileChooserParams.mode == FileChooserParams.MODE_OPEN_MULTIPLE) {
                            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                        }
                    }

                    var cameraIntent: Intent? = null
                    if (acceptsImage || wantsCapture) {
                        val photoDir = File(cacheDir, "camera_captures").apply { mkdirs() }
                        val photoFile = File(photoDir, "jy_${System.currentTimeMillis()}.jpg")
                        val photoUri = FileProvider.getUriForFile(
                            this@MainActivity,
                            "${BuildConfig.APPLICATION_ID}.fileprovider",
                            photoFile
                        )
                        pendingCameraUri = photoUri
                        cameraIntent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                            putExtra(MediaStore.EXTRA_OUTPUT, photoUri)
                            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        }
                    }

                    if (wantsCapture && cameraIntent != null) {
                        filePickerLauncher.launch(cameraIntent)
                    } else if (cameraIntent != null) {
                        val chooser = Intent.createChooser(contentIntent, "选择文件或拍照").apply {
                            putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(cameraIntent))
                        }
                        filePickerLauncher.launch(chooser)
                    } else {
                        filePickerLauncher.launch(contentIntent)
                    }
                    true
                } catch (_: Exception) {
                    pendingCameraUri = null
                    this@MainActivity.filePathCallback = null
                    false
                }
            }
        }
    }

    private fun exitCustomVideoFullscreen() {
        val view = customVideoView ?: return
        rootContainer.removeView(view)
        customVideoView = null
        customVideoCallback?.onCustomViewHidden()
        customVideoCallback = null
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.show(WindowInsetsCompat.Type.systemBars())
        applySystemBarTheme(activeThemeName)
        ViewCompat.requestApplyInsets(rootContainer)
    }

    private fun injectMacOsParityAndBridges(view: WebView) {
        pushDeviceLayoutToWeb()
        val encodedCss = encodedDesignCss
        val js = """
            (function() {
              try {
                if (!document.getElementById('jy-android-macos-css') && '$encodedCss') {
                  var cssText = decodeURIComponent(escape(atob('$encodedCss')));
                  var style = document.createElement('style');
                  style.id = 'jy-android-macos-css';
                  style.textContent = cssText;
                  document.head.appendChild(style);
                }

                var shell = document.querySelector('[data-portal-shell]');
                if (shell && !shell.querySelector('.jy-portal-fluid-backdrop')) {
                  var bd = document.createElement('div');
                  bd.className = 'jy-portal-fluid-backdrop';
                  bd.setAttribute('aria-hidden', 'true');
                  bd.innerHTML = '<div class="jy-portal-fluid-orb jy-portal-fluid-orb-a"></div><div class="jy-portal-fluid-orb jy-portal-fluid-orb-b"></div><div class="jy-portal-fluid-orb jy-portal-fluid-orb-c"></div>';
                  shell.insertBefore(bd, shell.firstChild);
                }

                if (!window.__jyThemeObserverInstalled) {
                  window.__jyThemeObserverInstalled = true;
                  var syncNow = function() {
                    var t = document.documentElement.getAttribute('data-theme') || 'dark';
                    if (window.JackYunAndroid && window.JackYunAndroid.syncTheme) {
                      window.JackYunAndroid.syncTheme(t);
                    }
                  };
                  syncNow();
                  new MutationObserver(syncNow).observe(document.documentElement, {
                    attributes: true,
                    attributeFilter: ['data-theme']
                  });
                }

                if (!window.__jyBlobDownloadHooked) {
                  window.__jyBlobDownloadHooked = true;
                  document.addEventListener('click', function(ev) {
                    var a = ev.target && ev.target.closest ? ev.target.closest('a[download]') : null;
                    if (!a) return;
                    var href = a.getAttribute('href') || '';
                    if (!href.startsWith('blob:') && !href.startsWith('data:')) return;
                    if (!window.JackYunAndroid || !window.JackYunAndroid.saveExportedFile) return;
                    ev.preventDefault();
                    var name = a.getAttribute('download') || ('jackyun-export-' + Date.now() + '.json');
                    fetch(href).then(function(r) { return r.blob(); }).then(function(blob) {
                      var reader = new FileReader();
                      reader.onloadend = function() {
                        var res = String(reader.result || '');
                        var b64 = res.indexOf(',') >= 0 ? res.slice(res.indexOf(',') + 1) : res;
                        window.JackYunAndroid.saveExportedFile(name, blob.type || 'application/octet-stream', b64);
                      };
                      reader.readAsDataURL(blob);
                    }).catch(function() {});
                  }, true);
                }
              } catch (e) {}
            })();
        """.trimIndent()
        view.evaluateJavascript(js, null)
    }

    private fun configureDownloads() {
        webView.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            if (url.startsWith("blob:") || url.startsWith("data:")) {
                Toast.makeText(this, "正在导出文件到下载目录…", Toast.LENGTH_SHORT).show()
                return@setDownloadListener
            }
            enqueueDownload(url, URLUtil.guessFileName(url, contentDisposition, mimeType), mimeType, userAgent)
        }
    }

    private fun enqueueDownload(url: String, fileName: String, mimeType: String?, userAgent: String? = null) {
        try {
            val uri = Uri.parse(url)
            val request = DownloadManager.Request(uri).apply {
                if (!mimeType.isNullOrBlank()) setMimeType(mimeType)
                if (!userAgent.isNullOrBlank()) addRequestHeader("User-Agent", userAgent)
                val cookies = CookieManager.getInstance().getCookie(url)
                if (!cookies.isNullOrEmpty()) {
                    addRequestHeader("Cookie", cookies)
                }
                setTitle(fileName)
                setDescription("JackYun 正在下载文件")
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "JackYun/$fileName")
            }
            val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            dm.enqueue(request)
            Toast.makeText(this, "已开始下载：$fileName", Toast.LENGTH_SHORT).show()
        } catch (_: Exception) {
            openExternalIntent(Uri.parse(url))
        }
    }

    private fun configureBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (customVideoView != null) {
                    exitCustomVideoFullscreen()
                    return
                }
                if (webView.canGoBack()) {
                    performHaptic("light")
                    webView.goBack()
                    return
                }
                val now = System.currentTimeMillis()
                if (now - lastBackPressedMs < 2000L) {
                    finish()
                } else {
                    lastBackPressedMs = now
                    Toast.makeText(this@MainActivity, "再按一次退出 JackYun", Toast.LENGTH_SHORT).show()
                }
            }
        })
    }

    private fun resolveTargetUrl(): String {
        val custom = prefs.getString(KEY_SERVER_URL, "").orEmpty().trim()
        return if (isValidHttpUrl(custom)) custom else defaultPortalUrl
    }

    private fun loadPortalUrl(url: String) {
        webView.settings.cacheMode = if (isNetworkAvailable()) {
            WebSettings.LOAD_DEFAULT
        } else {
            WebSettings.LOAD_CACHE_ELSE_NETWORK
        }
        webView.loadUrl(url)
    }

    private fun shouldStayInApp(host: String): Boolean {
        val h = host.lowercase()
        if (h.isEmpty()) return true
        if (h == PORTAL_HOST || h.endsWith(".$PORTAL_HOST")) return true
        if (h == ASSET_HOST) return true
        if (h == "localhost" || h == "127.0.0.1" || h.startsWith("192.168.") || h.startsWith("10.")) return true

        val customHost = Uri.parse(prefs.getString(KEY_SERVER_URL, "").orEmpty()).host?.lowercase()
        if (!customHost.isNullOrEmpty() && h == customHost) return true

        val macHost = Uri.parse(normalizeLanUrl(prefs.getString(KEY_MAC_LAN_URL, "").orEmpty())).host?.lowercase()
        if (!macHost.isNullOrEmpty() && h == macHost) return true

        val authDomains = listOf(
            "supabase.co",
            "github.com",
            "accounts.google.com",
            "login.microsoftonline.com",
            "appleid.apple.com"
        )
        return authDomains.any { h == it || h.endsWith(".$it") }
    }

    private fun openExternalIntent(uri: Uri): Boolean {
        return try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun handleIncomingShareIntent(intent: Intent?) {
        if (intent == null || intent.action != Intent.ACTION_SEND) return
        val mime = intent.type.orEmpty()
        if (mime.startsWith("text/")) {
            val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim().orEmpty()
            if (sharedText.isEmpty()) return
            runOnUiThread {
                AlertDialog.Builder(this)
                    .setTitle("收到分享内容")
                    .setMessage(sharedText.take(200))
                    .setPositiveButton("直接发送到 Mac (LocalDrop)") { _, _ ->
                        pushTextToMacLan(sharedText)
                    }
                    .setNeutralButton("复制并进入 JackYun") { _, _ ->
                        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                        cm.setPrimaryClip(ClipData.newPlainText("JackYun", sharedText))
                        Toast.makeText(this, "已复制到剪贴板，可在笔记或任务中粘贴", Toast.LENGTH_SHORT).show()
                    }
                    .setNegativeButton("取消", null)
                    .show()
            }
        } else {
            val streamUri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra(Intent.EXTRA_STREAM)
            } ?: return
            val displayName = resolveDisplayName(streamUri)
            runOnUiThread {
                AlertDialog.Builder(this)
                    .setTitle("收到分享文件：$displayName")
                    .setMessage("可以直接通过局域网 LocalDrop 发送给你的 Mac 桌面端。")
                    .setPositiveButton("直接发送到 Mac") { _, _ ->
                        ioExecutor.execute {
                            try {
                                val bytes = contentResolver.openInputStream(streamUri)?.use { it.readBytes() }
                                if (bytes != null && bytes.isNotEmpty()) {
                                    pushBytesToMacLan(displayName, mime.ifBlank { "application/octet-stream" }, bytes)
                                }
                            } catch (e: Exception) {
                                runOnUiThread {
                                    Toast.makeText(this, "读取文件失败：${e.message}", Toast.LENGTH_LONG).show()
                                }
                            }
                        }
                    }
                    .setNegativeButton("取消", null)
                    .show()
            }
        }
    }

    private fun resolveDisplayName(uri: Uri): String {
        contentResolver.query(uri, null, null, null, null)?.use { cursor ->
            val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (idx >= 0 && cursor.moveToFirst()) {
                return cursor.getString(idx) ?: "shared-file"
            }
        }
        return uri.lastPathSegment?.substringAfterLast('/') ?: "shared-file"
    }

    private fun saveExportedBytes(fileName: String, mimeType: String, bytes: ByteArray): File {
        val safeName = fileName.replace(Regex("[^a-zA-Z0-9._\\-\\u4e00-\\u9fa5]"), "_").ifBlank { "jackyun-export.json" }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                    put(MediaStore.Downloads.MIME_TYPE, mimeType)
                    put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/JackYun")
                }
                val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                if (uri != null) {
                    contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
                }
            } else {
                val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "JackYun")
                dir.mkdirs()
                FileOutputStream(File(dir, safeName)).use { it.write(bytes) }
            }
        } catch (_: Exception) {
            // Fall through to cache copy
        }

        val exportDir = File(cacheDir, "exports").apply { mkdirs() }
        val cachedFile = File(exportDir, safeName)
        FileOutputStream(cachedFile).use { it.write(bytes) }
        return cachedFile
    }

    private fun shareFileViaSheet(file: File, mimeType: String) {
        runOnUiThread {
            try {
                val uri = FileProvider.getUriForFile(this, "${BuildConfig.APPLICATION_ID}.fileprovider", file)
                val intent = Intent(Intent.ACTION_SEND).apply {
                    type = mimeType.ifBlank { "application/octet-stream" }
                    putExtra(Intent.EXTRA_STREAM, uri)
                    putExtra(Intent.EXTRA_SUBJECT, file.name)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                startActivity(Intent.createChooser(intent, "分享 ${file.name}"))
            } catch (e: Exception) {
                Toast.makeText(this, "分享失败：${e.message}", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun normalizeLanUrl(raw: String): String {
        val clean = raw.trim().trimEnd('/')
        if (clean.isEmpty()) return ""
        if (isValidHttpUrl(clean)) return clean
        return Uri.Builder().scheme("http").encodedAuthority(clean).build().toString()
    }

    private fun pushBytesToMacLan(fileName: String, mimeType: String, bytes: ByteArray) {
        val macBase = normalizeLanUrl(prefs.getString(KEY_MAC_LAN_URL, "").orEmpty())
        val macPin = prefs.getString(KEY_MAC_LAN_PIN, "").orEmpty().trim()
        if (macBase.isEmpty() || !Regex("^\\d{6}$").matches(macPin)) {
            runOnUiThread {
                Toast.makeText(this, "请先在「Mac 互联中心」填入 Mac 局域网地址与 6 位配对码", Toast.LENGTH_LONG).show()
                showMacConnectHubDialog()
            }
            return
        }
        ioExecutor.execute {
            try {
                val conn = (URL("$macBase/lan/files/upload").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    doOutput = true
                    connectTimeout = 8000
                    readTimeout = 20000
                    setRequestProperty("X-JackYun-Pin", macPin)
                    setRequestProperty("X-File-Name", URLEncoder.encode(fileName, "UTF-8"))
                    setRequestProperty("Content-Type", mimeType.ifBlank { "application/octet-stream" })
                }
                conn.outputStream.use { it.write(bytes) }
                val code = conn.responseCode
                conn.disconnect()
                runOnUiThread {
                    if (code in 200..299) {
                        performHaptic("success")
                        Toast.makeText(this, "已成功发送到 Mac 桌面端：$fileName", Toast.LENGTH_LONG).show()
                    } else {
                        Toast.makeText(this, "发送到 Mac 失败（HTTP $code），请检查配对码", Toast.LENGTH_LONG).show()
                    }
                }
            } catch (e: Exception) {
                runOnUiThread {
                    Toast.makeText(this, "无法连接 Mac（${e.message}），请确认在同一 Wi-Fi 并已开启局域网快传", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun pushTextToMacLan(text: String) {
        val macBase = normalizeLanUrl(prefs.getString(KEY_MAC_LAN_URL, "").orEmpty())
        val macPin = prefs.getString(KEY_MAC_LAN_PIN, "").orEmpty().trim()
        if (macBase.isEmpty() || !Regex("^\\d{6}$").matches(macPin)) {
            runOnUiThread {
                Toast.makeText(this, "请先在「Mac 互联中心」填入 Mac 局域网地址与 6 位配对码", Toast.LENGTH_LONG).show()
                showMacConnectHubDialog()
            }
            return
        }
        ioExecutor.execute {
            try {
                val payload = JSONObject().apply {
                    put("text", text)
                    put("from", "JackYun Android")
                }.toString().toByteArray(Charsets.UTF_8)
                val conn = (URL("$macBase/lan/files/text").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    doOutput = true
                    connectTimeout = 8000
                    readTimeout = 15000
                    setRequestProperty("X-JackYun-Pin", macPin)
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                }
                conn.outputStream.use { it.write(payload) }
                val code = conn.responseCode
                conn.disconnect()
                runOnUiThread {
                    if (code in 200..299) {
                        performHaptic("success")
                        Toast.makeText(this, "已发送文本到 Mac 桌面端 LocalDrop", Toast.LENGTH_SHORT).show()
                    } else {
                        Toast.makeText(this, "发送失败（HTTP $code），请检查配对码", Toast.LENGTH_LONG).show()
                    }
                }
            } catch (e: Exception) {
                runOnUiThread {
                    Toast.makeText(this, "无法连接 Mac：${e.message}", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun showMacInboxDialog() {
        val macBase = normalizeLanUrl(prefs.getString(KEY_MAC_LAN_URL, "").orEmpty())
        val macPin = prefs.getString(KEY_MAC_LAN_PIN, "").orEmpty().trim()
        if (macBase.isEmpty() || !Regex("^\\d{6}$").matches(macPin)) {
            Toast.makeText(this, "请先填入 Mac 局域网地址与 6 位配对码", Toast.LENGTH_SHORT).show()
            return
        }
        Toast.makeText(this, "正在获取 Mac LocalDrop 收件箱…", Toast.LENGTH_SHORT).show()
        ioExecutor.execute {
            try {
                val conn = (URL("$macBase/lan/files").openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 6000
                    readTimeout = 10000
                    setRequestProperty("X-JackYun-Pin", macPin)
                }
                val code = conn.responseCode
                val body = if (code in 200..299) conn.inputStream.bufferedReader().use { it.readText() } else ""
                conn.disconnect()
                if (code !in 200..299) {
                    runOnUiThread { Toast.makeText(this, "获取失败（HTTP $code），请检查配对码", Toast.LENGTH_LONG).show() }
                    return@execute
                }
                val drops = JSONObject(body).optJSONArray("drops") ?: JSONArray()
                val labels = mutableListOf<String>()
                val items = mutableListOf<JSONObject>()
                for (i in 0 until drops.length()) {
                    val obj = drops.optJSONObject(i) ?: continue
                    items.add(obj)
                    val kind = obj.optString("kind")
                    val title = if (kind == "text") "📝 ${obj.optString("text").take(42)}" else "📄 ${obj.optString("name")}"
                    labels.add(title)
                }
                runOnUiThread {
                    if (items.isEmpty()) {
                        Toast.makeText(this, "Mac LocalDrop 暂无传输记录", Toast.LENGTH_SHORT).show()
                        return@runOnUiThread
                    }
                    AlertDialog.Builder(this)
                        .setTitle("Mac 发来的文件与文字（点击下载/复制）")
                        .setItems(labels.toTypedArray()) { _, which ->
                            val selected = items[which]
                            if (selected.optString("kind") == "text") {
                                val text = selected.optString("text")
                                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                                cm.setPrimaryClip(ClipData.newPlainText("JackYun Mac", text))
                                performHaptic("success")
                                Toast.makeText(this, "已复制 Mac 文本到剪贴板", Toast.LENGTH_SHORT).show()
                            } else {
                                val id = URLEncoder.encode(selected.optString("id"), "UTF-8")
                                val name = selected.optString("name", "mac-file")
                                val mime = selected.optString("mime", "application/octet-stream")
                                val dlUrl = "$macBase/lan/files/download/$id?pin=${URLEncoder.encode(macPin, "UTF-8")}"
                                enqueueDownload(dlUrl, name, mime)
                            }
                        }
                        .setNegativeButton("关闭", null)
                        .show()
                }
            } catch (e: Exception) {
                runOnUiThread {
                    Toast.makeText(this, "连接 Mac 失败：${e.message}", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun checkForUpdatesFromGitHub() {
        Toast.makeText(this, "正在检查 GitHub 最新版本…", Toast.LENGTH_SHORT).show()
        ioExecutor.execute {
            try {
                val conn = (URL(githubLatestReleaseApiUrl).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 8000
                    readTimeout = 10000
                    setRequestProperty("Accept", "application/vnd.github+json")
                    setRequestProperty("User-Agent", "JackYunAndroid/${BuildConfig.VERSION_NAME}")
                }
                val code = conn.responseCode
                val body = if (code in 200..299) conn.inputStream.bufferedReader().use { it.readText() } else ""
                conn.disconnect()
                if (code !in 200..299) {
                    runOnUiThread { Toast.makeText(this, "检查更新失败（HTTP $code）", Toast.LENGTH_SHORT).show() }
                    return@execute
                }
                val json = JSONObject(body)
                val latestTag = json.optString("tag_name").removePrefix("v").trim()
                val assets = json.optJSONArray("assets") ?: JSONArray()
                var apkUrl = ""
                var apkName = "JackYun-Android-$latestTag-universal.apk"
                for (i in 0 until assets.length()) {
                    val asset = assets.optJSONObject(i) ?: continue
                    val name = asset.optString("name")
                    if (name.endsWith(".apk", ignoreCase = true)) {
                        apkName = name
                        apkUrl = asset.optString("browser_download_url")
                        break
                    }
                }
                runOnUiThread {
                    if (latestTag.isEmpty() || latestTag == BuildConfig.VERSION_NAME) {
                        Toast.makeText(this, "当前已是最新版本（v${BuildConfig.VERSION_NAME}）", Toast.LENGTH_SHORT).show()
                    } else if (apkUrl.isNotEmpty()) {
                        AlertDialog.Builder(this)
                            .setTitle("发现新版本 v$latestTag")
                            .setMessage("当前版本：v${BuildConfig.VERSION_NAME}\n最新版本：v$latestTag\n是否立即下载最新 APK 安装包？")
                            .setPositiveButton("立即下载 APK") { _, _ ->
                                enqueueDownload(apkUrl, apkName, "application/vnd.android.package-archive")
                            }
                            .setNegativeButton("稍后", null)
                            .show()
                    } else {
                        Toast.makeText(this, "发现新版本 v$latestTag，请前往 GitHub Releases 查看", Toast.LENGTH_LONG).show()
                    }
                }
            } catch (e: Exception) {
                runOnUiThread {
                    Toast.makeText(this, "检查更新失败：${e.message}", Toast.LENGTH_SHORT).show()
                }
            }
        }
    }

    private fun showMacConnectHubDialog() {
        runOnUiThread {
            val bgCard = GradientDrawable().apply {
                setColor(Color.parseColor("#11131A"))
                cornerRadius = dpToPx(20).toFloat()
            }
            val scroll = ScrollView(this).apply {
                background = bgCard
            }
            val container = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dpToPx(20), dpToPx(18), dpToPx(20), dpToPx(14))
            }

            fun makeLabel(text: String): TextView = TextView(this).apply {
                this.text = text
                setTextColor(Color.parseColor("#A1A8BD"))
                textSize = 12f
                setPadding(0, dpToPx(10), 0, dpToPx(4))
            }

            fun makeInput(value: String, hintText: String, inputTypeFlags: Int): EditText = EditText(this).apply {
                setText(value)
                hint = hintText
                inputType = inputTypeFlags
                setTextColor(Color.parseColor("#F5F5F7"))
                setHintTextColor(Color.parseColor("#63697D"))
                textSize = 14f
                setPadding(dpToPx(12), dpToPx(10), dpToPx(12), dpToPx(10))
                background = GradientDrawable().apply {
                    setColor(Color.parseColor("#191C26"))
                    cornerRadius = dpToPx(12).toFloat()
                    setStroke(dpToPx(1), Color.parseColor("#2B3040"))
                }
            }

            fun makeActionButton(label: String, onClick: () -> Unit): Button = Button(this).apply {
                text = label
                isAllCaps = false
                setTextColor(Color.parseColor("#F5F5F7"))
                textSize = 13f
                background = GradientDrawable().apply {
                    setColor(Color.parseColor("#1C2030"))
                    cornerRadius = dpToPx(12).toFloat()
                    setStroke(dpToPx(1), Color.parseColor("#2F364B"))
                }
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dpToPx(8) }
                setOnClickListener { onClick() }
            }

            val header = TextView(this).apply {
                text = "JackYun Mac 互联与原生中心"
                setTextColor(Color.parseColor("#F5F5F7"))
                textSize = 18f
                typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            }
            val sub = TextView(this).apply {
                text = "设备形态：${currentDeviceClass()} (${currentOrientationName()}) · v${BuildConfig.VERSION_NAME}"
                setTextColor(Color.parseColor("#7D859B"))
                textSize = 12f
                setPadding(0, dpToPx(4), 0, dpToPx(6))
            }

            val discoveredSnapshot: List<Pair<String, String>> = synchronized(discoveredLanHosts) {
                discoveredLanHosts.entries.map { it.key to it.value }
            }
            val currentConfiguredUrl = prefs.getString(KEY_SERVER_URL, "").orEmpty()
            val isMacHostMode = currentConfiguredUrl.contains(":45820") || (webView.url?.contains(":45820") == true)
            val modeSummary = if (isMacHostMode) "当前模式：连接 Mac 主机（全功能 + 本地 AI）" else "当前模式：独立运行（云端 / 离线可用）"

            container.addView(header)
            container.addView(sub)
            container.addView(makeLabel(modeSummary))
            val lanLandingPath = "/dashboard"
            container.addView(
                makeActionButton(if (isMacHostMode) "切回独立运行模式（脱离 Mac 使用）" else "切换至 LAN 本地服务器模式（同 Wi-Fi / 热点全功能）") {
                    if (isMacHostMode) {
                        prefs.edit().remove(KEY_SERVER_URL).apply()
                        loadPortalUrl(defaultPortalUrl)
                        Toast.makeText(this, "已切换为独立运行模式", Toast.LENGTH_SHORT).show()
                    } else if (discoveredSnapshot.isNotEmpty()) {
                        val firstHost = discoveredSnapshot.first().second
                        prefs.edit().putString(KEY_SERVER_URL, "$firstHost$lanLandingPath").apply()
                        loadPortalUrl("$firstHost$lanLandingPath")
                        Toast.makeText(this, "已连接 LAN 本地服务器：$firstHost", Toast.LENGTH_SHORT).show()
                    } else {
                        Toast.makeText(this, "正在扫描个人热点与局域网 Mac 主机…", Toast.LENGTH_SHORT).show()
                        probeHotspotLanHosts {
                            val refreshed = synchronized(discoveredLanHosts) { discoveredLanHosts.entries.firstOrNull() }
                            if (refreshed != null) {
                                prefs.edit().putString(KEY_SERVER_URL, "${refreshed.value}$lanLandingPath").apply()
                                loadPortalUrl("${refreshed.value}$lanLandingPath")
                                Toast.makeText(this, "热点探测成功：${refreshed.value}", Toast.LENGTH_SHORT).show()
                            } else {
                                Toast.makeText(this, "未自动发现 Mac 主机，请在下方填入 Mac 局域网/热点地址（端口 45820）", Toast.LENGTH_LONG).show()
                            }
                        }
                    }
                }
            )
            if (discoveredSnapshot.isNotEmpty()) {
                container.addView(makeLabel("已发现 LAN 本地服务器（Wi-Fi / 热点）"))
                for ((serviceName, hostUrl) in discoveredSnapshot) {
                    container.addView(
                        makeActionButton("直连 $serviceName ($hostUrl)") {
                            prefs.edit().putString(KEY_SERVER_URL, "$hostUrl$lanLandingPath").apply()
                            loadPortalUrl("$hostUrl$lanLandingPath")
                        }
                    )
                }
            }

            val macUrlInput = makeInput(
                prefs.getString(KEY_MAC_LAN_URL, "").orEmpty(),
                "例如 192.168.1.10:45818",
                InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            )
            val macPinInput = makeInput(
                prefs.getString(KEY_MAC_LAN_PIN, "").orEmpty(),
                "Mac 桌面端 6 位配对码",
                InputType.TYPE_CLASS_NUMBER
            )
            val portalUrlInput = makeInput(
                prefs.getString(KEY_SERVER_URL, "").orEmpty(),
                "留空默认官方云端 ($defaultPortalUrl)",
                InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            )

            val keepAwakeRow = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(0, dpToPx(12), 0, dpToPx(4))
            }
            val keepAwakeLabel = TextView(this).apply {
                text = "专注防息屏（保持屏幕常亮）"
                setTextColor(Color.parseColor("#E4E6EE"))
                textSize = 13.5f
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            }
            val keepAwakeSwitch = Switch(this).apply {
                isChecked = keepAwakeEnabled
                setOnCheckedChangeListener { _, isChecked ->
                    keepAwakeEnabled = isChecked
                    prefs.edit().putBoolean(KEY_KEEP_AWAKE, isChecked).apply()
                    if (isChecked) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    performHaptic("light")
                }
            }
            keepAwakeRow.addView(keepAwakeLabel)
            keepAwakeRow.addView(keepAwakeSwitch)

            container.addView(makeLabel("1. Mac 局域网 LocalDrop 地址（端口 45818，文件/文字/数据双向互通）"))
            container.addView(macUrlInput)
            container.addView(makeLabel("Mac 6 位配对码"))
            container.addView(macPinInput)
            container.addView(makeLabel("2. 工作台服务器地址（留空默认官方云端，或填局域网 Web 地址）"))
            container.addView(portalUrlInput)
            container.addView(keepAwakeRow)

            var dialogRef: AlertDialog? = null
            container.addView(makeActionButton("📡 测试 Mac LocalDrop 连通性与延迟") {
                val testUrl = normalizeLanUrl(macUrlInput.text.toString().trim().trimEnd('/'))
                val testPin = macPinInput.text.toString().trim()
                if (testUrl.isEmpty() || !Regex("^\\d{6}$").matches(testPin)) {
                    Toast.makeText(this, "请先填入 Mac 局域网地址与 6 位配对码", Toast.LENGTH_SHORT).show()
                    return@makeActionButton
                }
                Toast.makeText(this, "正在测速连接 Mac…", Toast.LENGTH_SHORT).show()
                ioExecutor.execute {
                    val started = System.currentTimeMillis()
                    try {
                        val conn = (URL("$testUrl/lan/files").openConnection() as HttpURLConnection).apply {
                            requestMethod = "GET"
                            connectTimeout = 4000
                            readTimeout = 4000
                            setRequestProperty("X-JackYun-Pin", testPin)
                        }
                        val code = conn.responseCode
                        conn.disconnect()
                        val ms = System.currentTimeMillis() - started
                        runOnUiThread {
                            if (code in 200..299) {
                                performHaptic("success")
                                Toast.makeText(this, "Mac LocalDrop 已连通 · 延迟 ${ms}ms", Toast.LENGTH_SHORT).show()
                            } else {
                                Toast.makeText(this, "连接返回 HTTP $code，请核对 6 位配对码", Toast.LENGTH_LONG).show()
                            }
                        }
                    } catch (e: Exception) {
                        runOnUiThread {
                            Toast.makeText(this, "无法连接 Mac：${e.message}", Toast.LENGTH_LONG).show()
                        }
                    }
                }
            })
            container.addView(makeActionButton("📥 查看 Mac 发来的文件与文字（LocalDrop 收件箱）") {
                prefs.edit()
                    .putString(KEY_MAC_LAN_URL, macUrlInput.text.toString().trim().trimEnd('/'))
                    .putString(KEY_MAC_LAN_PIN, macPinInput.text.toString().trim())
                    .apply()
                dialogRef?.dismiss()
                showMacInboxDialog()
            })
            container.addView(makeActionButton("🔄 检查 GitHub 最新 APK 更新") {
                dialogRef?.dismiss()
                checkForUpdatesFromGitHub()
            })

            scroll.addView(container)

            dialogRef = AlertDialog.Builder(this)
                .setView(scroll)
                .setPositiveButton("保存并应用") { _, _ ->
                    val newMacUrl = macUrlInput.text.toString().trim().trimEnd('/')
                    val newMacPin = macPinInput.text.toString().trim()
                    val newPortalUrl = portalUrlInput.text.toString().trim().trimEnd('/')

                    prefs.edit().apply {
                        putString(KEY_MAC_LAN_URL, newMacUrl)
                        putString(KEY_MAC_LAN_PIN, newMacPin)
                        if (newPortalUrl.isEmpty()) remove(KEY_SERVER_URL)
                        else if (isValidHttpUrl(newPortalUrl)) putString(KEY_SERVER_URL, newPortalUrl)
                    }.apply()

                    Toast.makeText(this, "已保存设置", Toast.LENGTH_SHORT).show()
                    loadPortalUrl(resolveTargetUrl())
                }
                .setNeutralButton("打开 Mac LocalDrop") { _, _ ->
                    val rawMac = macUrlInput.text.toString().trim().trimEnd('/')
                    val rawPin = macPinInput.text.toString().trim()
                    prefs.edit()
                        .putString(KEY_MAC_LAN_URL, rawMac)
                        .putString(KEY_MAC_LAN_PIN, rawPin)
                        .apply()
                    val base = normalizeLanUrl(rawMac)
                    if (base.isEmpty()) {
                        Toast.makeText(this, "请先输入 Mac 局域网 LocalDrop 地址", Toast.LENGTH_SHORT).show()
                    } else {
                        val dest = if (rawPin.isNotEmpty()) "$base/?pin=$rawPin" else base
                        loadPortalUrl(dest)
                    }
                }
                .setNegativeButton("导出数据到 Mac") { _, _ ->
                    triggerWebExportToMac()
                }
                .create()
            dialogRef.show()
        }
    }

    private fun triggerWebExportToMac() {
        val js = """
            (function() {
              try {
                var snap = window.__JACKYUN_EXPORT_SNAPSHOT__ ? window.__JACKYUN_EXPORT_SNAPSHOT__() : null;
                if (!snap) {
                  var dump = {};
                  for (var i = 0; i < localStorage.length; i++) {
                    var k = localStorage.key(i);
                    if (k && !k.startsWith('sb-')) dump[k] = localStorage.getItem(k);
                  }
                  snap = {
                    fileName: 'jackyun-android-export-' + new Date().toISOString().slice(0,10) + '.json',
                    json: JSON.stringify({ format: 'jackyun-cross-device-export-v1', sourcePlatform: 'android', exportedAt: new Date().toISOString(), localStorage: dump }, null, 2)
                  };
                }
                var b64 = btoa(unescape(encodeURIComponent(snap.json)));
                if (window.JackYunAndroid && window.JackYunAndroid.saveExportedFile) {
                  window.JackYunAndroid.saveExportedFile(snap.fileName, 'application/json', b64);
                }
              } catch (e) {}
            })();
        """.trimIndent()
        runOnUiThread {
            webView.evaluateJavascript(js, null)
        }
    }

    private fun performHaptic(style: String) {
        runOnUiThread {
            val code = when (style.lowercase()) {
                "success", "confirm" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
                "error", "reject" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS
                "medium" -> HapticFeedbackConstants.LONG_PRESS
                else -> HapticFeedbackConstants.KEYBOARD_TAP
            }
            webView.performHapticFeedback(code)
        }
    }

    private fun isValidHttpUrl(url: String): Boolean {
        val u = url.trim().lowercase()
        return u.startsWith("http://") || u.startsWith("https://")
    }

    private fun isNetworkAvailable(): Boolean {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val network = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(network) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private fun dpToPx(dp: Int): Int {
        return (dp * resources.displayMetrics.density).toInt()
    }

    private fun requestRuntimePermissionsIfNeeded() {
        val needed = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (needed.isNotEmpty()) {
            permissionLauncher.launch(needed.toTypedArray())
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "JackYun 专注与提醒",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "番茄专注、复习提醒与系统通知"
            }
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(channel)
        }
    }

    inner class JackYunBridge {
        @JavascriptInterface
        fun getPlatformInfo(): String {
            return JSONObject().apply {
                put("platform", "android")
                put("architecture", "portal-shell")
                put("version", BuildConfig.VERSION_NAME)
                put("versionCode", BuildConfig.VERSION_CODE)
                put("sdkInt", Build.VERSION.SDK_INT)
                put("deviceClass", currentDeviceClass())
                put("orientation", currentOrientationName())
                put("portalUrl", resolveTargetUrl())
                put("customServerUrl", prefs.getString(KEY_SERVER_URL, "").orEmpty())
                put("macLanUrl", prefs.getString(KEY_MAC_LAN_URL, "").orEmpty())
                put("keepAwake", keepAwakeEnabled)
            }.toString()
        }

        @JavascriptInterface
        fun syncTheme(theme: String) {
            applySystemBarTheme(theme)
        }

        @JavascriptInterface
        fun haptic(style: String) {
            performHaptic(style)
        }

        @JavascriptInterface
        fun checkForUpdates() {
            checkForUpdatesFromGitHub()
        }

        @JavascriptInterface
        fun openMacInbox() {
            showMacInboxDialog()
        }

        @JavascriptInterface
        fun saveExportedFile(fileName: String, mimeType: String, base64Data: String): Boolean {
            return try {
                val bytes = Base64.decode(base64Data, Base64.DEFAULT)
                val cachedFile = saveExportedBytes(fileName, mimeType, bytes)
                runOnUiThread {
                    performHaptic("success")
                    AlertDialog.Builder(this@MainActivity)
                        .setTitle("导出成功：${cachedFile.name}")
                        .setMessage("文件已保存到手机「下载 / JackYun」目录。你可以立即通过局域网发送到 Mac 桌面端，或调用系统分享。")
                        .setPositiveButton("直接发送到 Mac") { _, _ ->
                            pushBytesToMacLan(cachedFile.name, mimeType, bytes)
                        }
                        .setNeutralButton("系统分享") { _, _ ->
                            shareFileViaSheet(cachedFile, mimeType)
                        }
                        .setNegativeButton("完成", null)
                        .show()
                }
                true
            } catch (e: Exception) {
                runOnUiThread {
                    Toast.makeText(this@MainActivity, "导出失败：${e.message}", Toast.LENGTH_LONG).show()
                }
                false
            }
        }

        @JavascriptInterface
        fun openMacConnectHub() {
            showMacConnectHubDialog()
        }

        @JavascriptInterface
        fun openNativeSettings() {
            showMacConnectHubDialog()
        }

        @JavascriptInterface
        fun getServerUrl(): String = resolveTargetUrl()

        @JavascriptInterface
        fun connectServer(url: String): Boolean {
            val clean = url.trim().trimEnd('/')
            if (!isValidHttpUrl(clean)) return false
            prefs.edit().putString(KEY_SERVER_URL, clean).apply()
            runOnUiThread { loadPortalUrl(clean) }
            return true
        }

        @JavascriptInterface
        fun resetToOfficialPortal() {
            prefs.edit().remove(KEY_SERVER_URL).apply()
            runOnUiThread { loadPortalUrl(defaultPortalUrl) }
        }

        @JavascriptInterface
        fun reloadPortal() {
            runOnUiThread { loadPortalUrl(resolveTargetUrl()) }
        }

        @JavascriptInterface
        fun isMacLanMode(): Boolean {
            val configured = prefs.getString(KEY_SERVER_URL, "").orEmpty()
            return configured.contains(":45820")
        }

        @JavascriptInterface
        fun probeAndConnectMacLan() {
            runOnUiThread {
                Toast.makeText(this@MainActivity, "正在探测局域网 / 个人热点 Mac 本地服务器…", Toast.LENGTH_SHORT).show()
            }
            probeHotspotLanHosts {
                val found = synchronized(discoveredLanHosts) { discoveredLanHosts.values.firstOrNull() }
                val landing = "/dashboard"
                if (found != null) {
                    prefs.edit().putString(KEY_SERVER_URL, "$found$landing").apply()
                    loadPortalUrl("$found$landing")
                    Toast.makeText(this@MainActivity, "已连入 Mac 本地服务器：$found", Toast.LENGTH_SHORT).show()
                } else {
                    Toast.makeText(this@MainActivity, "未自动发现 Mac，可打开 Mac 互联中心手动填入地址", Toast.LENGTH_LONG).show()
                    showMacConnectHubDialog()
                }
            }
        }

        @JavascriptInterface
        fun setKeepAwake(enabled: Boolean) {
            keepAwakeEnabled = enabled
            prefs.edit().putBoolean(KEY_KEEP_AWAKE, enabled).apply()
            runOnUiThread {
                if (enabled) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                } else {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
            }
        }

        @JavascriptInterface
        fun shareText(title: String, text: String) {
            runOnUiThread {
                val intent = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_SUBJECT, title)
                    putExtra(Intent.EXTRA_TEXT, text)
                }
                startActivity(Intent.createChooser(intent, title.ifBlank { "分享自 JackYun" }))
            }
        }

        @JavascriptInterface
        fun showToast(message: String) {
            runOnUiThread {
                Toast.makeText(this@MainActivity, message, Toast.LENGTH_SHORT).show()
            }
        }

        @JavascriptInterface
        fun showNotification(title: String, body: String) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.POST_NOTIFICATIONS
                ) != PackageManager.PERMISSION_GRANTED
            ) {
                return
            }
            val notification = NotificationCompat.Builder(this@MainActivity, CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title)
                .setContentText(body)
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setAutoCancel(true)
                .build()
            NotificationManagerCompat.from(this@MainActivity)
                .notify((System.currentTimeMillis() % 100000).toInt(), notification)
        }

        @JavascriptInterface
        fun openExternalUrl(url: String) {
            val clean = url.trim()
            if (isValidHttpUrl(clean)) {
                runOnUiThread {
                    openExternalIntent(Uri.parse(clean))
                }
            }
        }

        @JavascriptInterface
        fun saveOfflinePack(json: String): Boolean {
            return try {
                File(filesDir, "offline_pack.json").writeText(json, Charsets.UTF_8)
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun loadOfflinePack(): String {
            return try {
                val f = File(filesDir, "offline_pack.json")
                if (f.exists()) f.readText(Charsets.UTF_8) else ""
            } catch (_: Exception) {
                ""
            }
        }

        @JavascriptInterface
        fun saveOfflineOutbox(json: String): Boolean {
            return try {
                File(filesDir, "offline_outbox.json").writeText(json, Charsets.UTF_8)
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun loadOfflineOutbox(): String {
            return try {
                val f = File(filesDir, "offline_outbox.json")
                if (f.exists()) f.readText(Charsets.UTF_8) else ""
            } catch (_: Exception) {
                ""
            }
        }
    }
}
