package top.jackyun.android

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.text.InputType
import android.view.Gravity
import android.view.View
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
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject

/**
 * JackYun Android — Formal Full-Portal Native Shell.
 *
 * Uses the exact same architecture as JackYun macOS Desktop:
 * wraps the full JackYun Web Portal / PWA with persistent session cookies,
 * offline cache fallback, mobile safe-area & touch adaptations, and native
 * Android integrations (file/camera picker, DownloadManager, keep-screen-on,
 * notifications, share sheet, and LAN/self-hosted server switcher).
 */
class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var progressBar: ProgressBar
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var lastBackPressedMs: Long = 0L
    private var keepAwakeEnabled: Boolean = false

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
                else -> null
            }
        } else {
            null
        }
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
        private const val CHANNEL_ID = "jackyun_focus_channel"
        private const val BG_COLOR = "#0A0A0C"
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.statusBarColor = Color.parseColor(BG_COLOR)
        window.navigationBarColor = Color.parseColor(BG_COLOR)
        createNotificationChannel()
        requestRuntimePermissionsIfNeeded()

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor(BG_COLOR))
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor(BG_COLOR))
            overScrollMode = View.OVER_SCROLL_NEVER
        }

        progressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
            visibility = View.GONE
        }

        root.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        root.addView(
            progressBar,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                dpToPx(3),
                Gravity.TOP
            )
        )

        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        setContentView(root)

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        configureCookies()
        configureWebView(assetLoader)
        configureDownloads()
        configureBackNavigation()

        val launchUrl = intent?.dataString?.takeIf { isValidHttpUrl(it) } ?: resolveTargetUrl()
        loadPortalUrl(launchUrl)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val deepLink = intent.dataString
        if (!deepLink.isNullOrBlank() && isValidHttpUrl(deepLink)) {
            loadPortalUrl(deepLink)
        }
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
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
            userAgentString = "$userAgentString JackYunAndroid/${BuildConfig.VERSION_NAME}"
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

            override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                progressBar.visibility = View.GONE
                CookieManager.getInstance().flush()
                if (url != null && !url.startsWith(offlineFallbackUrl)) {
                    injectMobileAdaptations(view)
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
                return try {
                    val intent = fileChooserParams.createIntent().apply {
                        if (fileChooserParams.mode == FileChooserParams.MODE_OPEN_MULTIPLE) {
                            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                        }
                    }
                    filePickerLauncher.launch(intent)
                    true
                } catch (_: Exception) {
                    this@MainActivity.filePathCallback = null
                    false
                }
            }
        }
    }

    private fun configureDownloads() {
        webView.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            try {
                val uri = Uri.parse(url)
                val fileName = URLUtil.guessFileName(url, contentDisposition, mimeType)
                val request = DownloadManager.Request(uri).apply {
                    setMimeType(mimeType)
                    addRequestHeader("User-Agent", userAgent)
                    val cookies = CookieManager.getInstance().getCookie(url)
                    if (!cookies.isNullOrEmpty()) {
                        addRequestHeader("Cookie", cookies)
                    }
                    setTitle(fileName)
                    setDescription("JackYun 正在下载文件")
                    setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
                }
                val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                dm.enqueue(request)
                Toast.makeText(this, "开始下载：$fileName", Toast.LENGTH_SHORT).show()
            } catch (_: Exception) {
                openExternalIntent(Uri.parse(url))
            }
        }
    }

    private fun configureBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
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

        // Keep common OAuth / SSO sign-in flows inside the app session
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

    private fun injectMobileAdaptations(view: WebView) {
        val versionName = BuildConfig.VERSION_NAME
        val versionCode = BuildConfig.VERSION_CODE
        val js = """
            (function() {
              try {
                window.__JACKYUN_ANDROID__ = {
                  platform: 'android',
                  version: '$versionName',
                  versionCode: $versionCode
                };
                document.documentElement.classList.add('jackyun-android-shell');
                if (!document.getElementById('jackyun-android-mobile-css')) {
                  var style = document.createElement('style');
                  style.id = 'jackyun-android-mobile-css';
                  style.textContent = [
                    'html, body { overscroll-behavior-y: contain; -webkit-tap-highlight-color: transparent; max-width: 100vw; overflow-x: clip; }',
                    'button, a, [role="button"] { touch-action: manipulation; }',
                    'input, textarea, select { font-size: max(16px, 1em); }'
                  ].join('\n');
                  document.head.appendChild(style);
                }
              } catch (e) {}
            })();
        """.trimIndent()
        view.evaluateJavascript(js, null)
    }

    private fun showServerSwitcherDialog() {
        runOnUiThread {
            val container = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dpToPx(20), dpToPx(14), dpToPx(20), dpToPx(4))
            }
            val hint = TextView(this).apply {
                text = "默认连接官方云端 JackYun Portal（与网页版 / macOS 云端完全同步）。留空即恢复官方地址，也可输入局域网自托管 Web 地址。"
                textSize = 13f
            }
            val input = EditText(this).apply {
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
                setText(prefs.getString(KEY_SERVER_URL, "").orEmpty())
                this.hint = defaultPortalUrl
            }
            container.addView(hint)
            container.addView(input)

            AlertDialog.Builder(this)
                .setTitle("JackYun 服务器设置")
                .setView(container)
                .setPositiveButton("保存并连接") { _, _ ->
                    val raw = input.text.toString().trim().trimEnd('/')
                    if (raw.isEmpty()) {
                        prefs.edit().remove(KEY_SERVER_URL).apply()
                        Toast.makeText(this, "已恢复官方云端 JackYun", Toast.LENGTH_SHORT).show()
                        loadPortalUrl(defaultPortalUrl)
                    } else if (isValidHttpUrl(raw)) {
                        prefs.edit().putString(KEY_SERVER_URL, raw).apply()
                        Toast.makeText(this, "正在连接：$raw", Toast.LENGTH_SHORT).show()
                        loadPortalUrl(raw)
                    } else {
                        Toast.makeText(this, "请输入以 http:// 或 https:// 开头的有效地址", Toast.LENGTH_LONG).show()
                    }
                }
                .setNeutralButton("恢复官方默认") { _, _ ->
                    prefs.edit().remove(KEY_SERVER_URL).apply()
                    loadPortalUrl(defaultPortalUrl)
                }
                .setNegativeButton("取消", null)
                .show()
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
                put("portalUrl", resolveTargetUrl())
                put("customServerUrl", prefs.getString(KEY_SERVER_URL, "").orEmpty())
                put("keepAwake", keepAwakeEnabled)
            }.toString()
        }

        @JavascriptInterface
        fun getServerUrl(): String {
            return resolveTargetUrl()
        }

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
        fun openNativeSettings() {
            showServerSwitcherDialog()
        }

        @JavascriptInterface
        fun setKeepAwake(enabled: Boolean) {
            keepAwakeEnabled = enabled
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
    }
}
