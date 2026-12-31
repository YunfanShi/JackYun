package top.jackyun.android

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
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
import android.os.Handler
import android.os.Looper
import android.speech.RecognizerIntent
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
import android.webkit.RenderProcessGoneDetail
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
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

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
    private lateinit var assetLoader: WebViewAssetLoader
    private var offlineWebViewMode = false
    private lateinit var progressBar: ProgressBar
    private lateinit var splashOverlay: FrameLayout
    private lateinit var routeGuardPanel: FrameLayout
    private lateinit var routeGuardMessage: TextView
    private lateinit var routeGuardRetry: Button
    private var routeGuardToken = 0L
    private var routeGuardPending = false
    private var routeGuardTarget = ""
    private var useCompatibilityRendering = false
    private lateinit var routeGuardCompatibility: Button
    private var routeGuardCommitted = false
    private var routeGuardStarted = false
    private var departingOfflineView: WebView? = null
    private lateinit var routeGuardTitle: TextView
    private lateinit var routeGuardSpinner: ProgressBar
    private var liveFailureNotice = ""
    private var routeGuardStage = "idle"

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

    private val connectionHandler = Handler(Looper.getMainLooper())
    private val connectionLock = Any()
    private val connectionEvents = ArrayDeque<JSONObject>()
    @Volatile private var foregroundActive = false
    @Volatile private var connectionState = "idle"
    @Volatile private var connectionAttempts = 0
    @Volatile private var connectionCheckedAt = 0L
    @Volatile private var nextRetryAt = 0L
    @Volatile private var connectionRoute = "hub"
    private val recoveryInFlight = java.util.concurrent.atomic.AtomicBoolean(false)
    private val rememberedSyncInFlight = java.util.concurrent.atomic.AtomicBoolean(false)
    private val syncActivityCount = java.util.concurrent.atomic.AtomicInteger(0)
    private val routeGeneration = java.util.concurrent.atomic.AtomicLong(0)
    private val reconnectTick = Runnable { checkRememberedConnection() }

    private val offlineSyncLock = Any()
    private val routeRecoveryLock = Any()
    private val hotspotScanInFlight = java.util.concurrent.atomic.AtomicBoolean(false)
    @Volatile private var pendingQrJoinBase = ""
    private val offlineOperationKeys = listOf("reviews", "taskUpdates", "newTasks", "noteUpdates", "handoffs")
    private val offlineFilesLock = Any()
    private val ioExecutor = Executors.newFixedThreadPool(3)
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var nsdManager: NsdManager? = null
    private var nsdDiscoveryListener: NsdManager.DiscoveryListener? = null
    private data class DiscoveredMac(
        val name: String,
        val url: String,
        val ip: String,
        val version: String,
        val latencyMs: Long,
        val requiresPin: Boolean,
        val source: String,
        val discoveredAt: Long
    )
    private val discoveredLanHosts = linkedMapOf<String, DiscoveredMac>() // normalized url -> DiscoveredMac
    private var activeHubDialog: AlertDialog? = null
    private var pendingWebPermissionRequest: PermissionRequest? = null
    private val dropPollInFlight = java.util.concurrent.atomic.AtomicBoolean(false)
    private val pendingScanSyncInFlight = java.util.concurrent.atomic.AtomicBoolean(false)
    private val seenDropIds = linkedSetOf<String>()
    private val recentDropItems = ArrayDeque<JSONObject>()
    private val dropPollTick = Runnable { pollMacDropInbox() }
    private val pendingDropLock = Any()
    private var dropDownloadReceiver: BroadcastReceiver? = null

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

    private val recoveryPicker = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null || !offlineWebViewMode) return@registerForActivityResult
        val target = webView
        ioExecutor.execute {
            try {
                val raw = contentResolver.openInputStream(uri)?.use { input ->
                    val buffer = ByteArray(8192)
                    val output = java.io.ByteArrayOutputStream()
                    while (true) {
                        val len = input.read(buffer)
                        if (len < 0) break
                        if (output.size() + len > 4 * 1024 * 1024) throw IllegalArgumentException("备份大于 4 MB")
                        output.write(buffer, 0, len)
                    }
                    output.toString("UTF-8")
                } ?: throw IllegalArgumentException("无法读取备份")
                val backup = JSONObject(raw)
                if (backup.optString("format") != "jackyun-offline-recovery-v1") throw IllegalArgumentException("不是 JackYun 离线备份")
                val queue = parseOfflineQueue(backup.getJSONObject("outbox").toString())
                val seen = mutableSetOf<String>()
                val count = offlineOperationKeys.sumOf { key ->
                    val rows = queue.optJSONArray(key) ?: JSONArray()
                    for (i in 0 until rows.length()) {
                        val id = rows.getJSONObject(i).optString("opId")
                        if (!Regex("^[a-zA-Z0-9:_-]{1,120}$").matches(id) || !seen.add("$key:$id"))
                            throw IllegalArgumentException("备份含有无效或重复的操作编号")
                    }
                    rows.length()
                }
                if (count == 0) throw IllegalArgumentException("备份中没有待同步记录")
                // Import is conservative: never merge a historical queue over unsynced current data.
                runOnUiThread {
                    if (isDestroyed || target !== webView || !offlineWebViewMode) return@runOnUiThread
                    AlertDialog.Builder(this)
                        .setTitle("恢复离线记录")
                        .setMessage("将恢复 $count 条记录到本机待同步队列。仅允许恢复到原 Mac，且当前队列必须为空。")
                        .setNegativeButton("取消", null)
                        .setPositiveButton("恢复") { _, _ ->
                            val message = try {
                                synchronized(offlineFilesLock) {
                                    if (syncActivityCount.get() > 0 || rememberedSyncInFlight.get()) throw IllegalStateException("同步进行中，请稍后再试")
                                    val host = JSONObject(readOfflineFile("offline_pack.json", strict = true)).optString("hostId")
                                    if (host.isBlank() || host != backup.optString("hostId")) throw IllegalArgumentException("备份不属于当前 Mac")
                                    val existing = parseOfflineQueue(readOfflineFile("offline_outbox.json", strict = true))
                                    if (offlineOperationKeys.any { (existing.optJSONArray(it)?.length() ?: 0) > 0 }) throw IllegalStateException("当前队列不为空，请先同步或另行备份处理")
                                    if (!writeOfflineFile("offline_outbox.json", queue.toString())) throw IllegalStateException("无法写入恢复记录")
                                    writeOfflineFile("offline_sync_issues.json", "{\"issues\":[]}")
                                }
                                "已恢复 $count 条记录，请核对后同步"
                            } catch (e: Exception) { e.message ?: "恢复失败，原记录已保留" }
                            Toast.makeText(this, message, Toast.LENGTH_LONG).show()
                            if (target === webView && offlineWebViewMode) target.evaluateJavascript("window.__JACKYUN_RECOVERY_DONE__ && window.__JACKYUN_RECOVERY_DONE__()", null)
                        }.show()
                }
            } catch (e: Exception) {
                runOnUiThread { Toast.makeText(this, e.message ?: "备份无法读取", Toast.LENGTH_LONG).show() }
            }
        }
    }

    private var voiceView: WebView? = null
    private var voiceUrl: String? = null
    private val voiceLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val text = if (result.resultCode == RESULT_OK)
            result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull().orEmpty() else ""
        finishVoiceInput(text, if (text.isBlank()) "语音识别已取消或没有结果" else "")
    }

    private fun finishVoiceInput(text: String, error: String) {
        val target = voiceView
        val url = voiceUrl
        voiceView = null
        voiceUrl = null
        if (target == null || target !== webView || target.url != url || offlineWebViewMode || isDestroyed) return
        val detail = JSONObject().put("text", text).put("error", error)
        target.evaluateJavascript("window.dispatchEvent(new CustomEvent('jackyun-ai-voice-result',{detail:JSON.parse(${JSONObject.quote(detail.toString())})}));", null)
    }

    private fun beginVoiceInput() {
        runOnUiThread {
            if (offlineWebViewMode || !foregroundActive || isDestroyed || voiceView != null) return@runOnUiThread
            voiceView = webView
            voiceUrl = webView.url
            try {
                voiceLauncher.launch(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                })
            } catch (_: Exception) { finishVoiceInput("", "此设备没有可用的系统语音识别服务") }
        }
    }

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val req = pendingWebPermissionRequest
        pendingWebPermissionRequest = null
        if (req != null) {
            val camGranted = results[Manifest.permission.CAMERA] == true ||
                ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
            if (camGranted) {
                try { req.grant(req.resources) } catch (_: Exception) {}
            } else {
                try { req.deny() } catch (_: Exception) {}
            }
        }
    }

    private val dropFilePicker = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri == null) return@registerForActivityResult
        uploadUriToMacDrop(uri)
    }

    companion object {
        private const val PORTAL_HOST = "jackyun.top"
        private const val ASSET_HOST = "appassets.androidplatform.net"
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_MAC_LAN_URL = "mac_lan_url"
        private const val KEY_MAC_LAN_PIN = "mac_lan_pin" // remove legacy persisted PIN after upgrade
        private const val KEY_MAC_RESUME_PROOF = "mac_resume_proof"
        private const val KEY_AUTO_ROUTE = "auto_portal_route"
        private const val KEY_KEEP_AWAKE = "keep_awake"
        private const val KEY_PENDING_DROP_DOWNLOADS = "pending_drop_downloads"
        private const val CHANNEL_ID = "jackyun_focus_channel"
        private const val DROP_CHANNEL_ID = "jackyun_drop_channel"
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

        webView = createWorkspaceWebView()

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

        routeGuardPanel = buildRouteGuard()
        rootContainer.addView(routeGuardPanel, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))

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

        assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        configureCookies()
        configureWebView(assetLoader, offlineOnly = false)
        configureDownloads()
        registerDropDownloadReceiver()
        configureBackNavigation()

        prefs.edit().remove(KEY_MAC_LAN_PIN).apply()
        registerNetworkRecoveryCallback()
        rootContainer.postDelayed({ dismissSplashOverlay() }, 3500L)

        val initialUrl = resolveLaunchUrl(intent)
        val initialUri = Uri.parse(initialUrl)
        val cachedLanLanding = initialUri.port == 45820 && initialUri.path in listOf("", "/", "/m", "/dashboard")
        // Show the cached workspace immediately; entering live mode is deliberate.
        val shortcut = offlineShortcutUrl(intent)
        if (shortcut != null) loadPortalUrl(shortcut)
        else if (intent?.data == null && prefs.getBoolean(KEY_AUTO_ROUTE, false)) openPreferredWorkspace()
        else loadPortalUrl(if (cachedLanLanding) offlineFallbackUrl else initialUrl)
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
                if (uri.host == "join") {
                    connectByQrUrl(uri.toString())
                    return
                }
                val target = offlineShortcutUrl(intent) ?: resolveLaunchUrl(intent)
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
        foregroundActive = true
        startLanHostDiscovery()
        scheduleConnectionCheck(0)
        scheduleDropPoll(1500L)
        reconcilePendingDropDownloads()
        notifyOfflineNetworkAvailable()
    }

    override fun onPause() {
        super.onPause()
        foregroundActive = false
        connectionHandler.removeCallbacks(reconnectTick)
        connectionHandler.removeCallbacks(dropPollTick)
        stopLanHostDiscovery()
        CookieManager.getInstance().flush()
    }

    private fun isUsableLanIpv4(raw: String?): Boolean {
        val ip = raw?.trim().orEmpty()
        if (ip.isEmpty() || ip.contains(":")) return false
        val parts = ip.split(".")
        if (parts.size != 4) return false
        val nums = parts.map { it.toIntOrNull() ?: return false }
        if (nums.any { it !in 0..255 }) return false
        if (nums[0] == 127 || nums[0] == 0) return false
        if (nums[0] == 169 && nums[1] == 254) return false
        if (nums[0] == 198 && (nums[1] == 18 || nums[1] == 19)) return false
        if (nums[0] == 100 && nums[1] in 64..127) return false
        return isPrivateLanHost(ip)
    }

    private fun probeLanPing(baseUrl: String, timeoutMs: Int = 1200): JSONObject? {
        var conn: HttpURLConnection? = null
        val t0 = System.currentTimeMillis()
        return try {
            conn = (URL("${baseUrl.trimEnd('/')}/__lan_ping").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                instanceFollowRedirects = false
                connectTimeout = timeoutMs
                readTimeout = timeoutMs
                useCaches = false
            }
            if (conn.responseCode == 200) {
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                val json = JSONObject(body)
                if (json.optBoolean("ok", false) && json.optString("product").startsWith("JackYun")) {
                    json.put("_latencyMs", (System.currentTimeMillis() - t0).coerceAtLeast(1L))
                    json
                } else null
            } else {
                null
            }
        } catch (_: Exception) {
            null
        } finally {
            try { conn?.disconnect() } catch (_: Exception) {}
        }
    }

    private fun discoveredMacsJsonArray(): JSONArray {
        val arr = JSONArray()
        val savedBase = normalizeLanHostBaseUrl(prefs.getString(KEY_MAC_LAN_URL, "").orEmpty())
        synchronized(discoveredLanHosts) {
            for (mac in discoveredLanHosts.values.sortedBy { it.latencyMs }) {
                arr.put(JSONObject().apply {
                    put("name", mac.name)
                    put("url", mac.url)
                    put("ip", mac.ip)
                    put("version", mac.version)
                    put("latencyMs", mac.latencyMs)
                    put("requiresPin", mac.requiresPin)
                    put("source", mac.source)
                    put("paired", savedBase == mac.url && pairedSessionCookie(mac.url).isNotEmpty())
                })
            }
        }
        return arr
    }

    private fun pushDiscoveredMacsToWeb() {
        val json = discoveredMacsJsonArray().toString()
        runOnUiThread {
            if (!isDestroyed && ::webView.isInitialized && offlineWebViewMode) {
                webView.evaluateJavascript(
                    "window.__onDiscoveredMacs && window.__onDiscoveredMacs(JSON.parse(${JSONObject.quote(json)}));",
                    null
                )
            }
        }
    }

    private fun recordVerifiedLanHost(serviceName: String, baseUrl: String, ping: JSONObject? = null, source: String = "lan") {
        val cleanBase = normalizeLanHostBaseUrl(baseUrl)
        if (cleanBase.isEmpty()) return
        val ip = Uri.parse(cleanBase).host.orEmpty()
        val hostName = ping?.optString("hostName").orEmpty().ifBlank { serviceName.ifBlank { "Mac 主机" } }
        val version = ping?.optString("version").orEmpty()
        val latencyMs = ping?.optLong("_latencyMs", 15L) ?: 15L
        val requiresPin = ping?.optBoolean("requiresPin", true) ?: true
        val isNew: Boolean
        synchronized(discoveredLanHosts) {
            isNew = !discoveredLanHosts.containsKey(cleanBase)
            discoveredLanHosts[cleanBase] = DiscoveredMac(
                name = hostName,
                url = cleanBase,
                ip = ip,
                version = version,
                latencyMs = latencyMs,
                requiresPin = requiresPin,
                source = source,
                discoveredAt = System.currentTimeMillis()
            )
        }
        pushDiscoveredMacsToWeb()
        notifyOfflineNetworkAvailable()
        if (isNew) {
            runOnUiThread {
                Toast.makeText(
                    this@MainActivity,
                    "已发现附近 Mac：$hostName (${latencyMs}ms)",
                    Toast.LENGTH_SHORT
                ).show()
            }
        }
    }

    private fun getLocalPrivateIpv4Addresses(): List<String> {
        val result = linkedSetOf<String>()
        try {
            val ifaces = NetworkInterface.getNetworkInterfaces() ?: return emptyList()
            while (ifaces.hasMoreElements()) {
                val nif = ifaces.nextElement()
                if (!nif.isUp || nif.isLoopback) continue
                val addrs = nif.inetAddresses
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        val ip = addr.hostAddress?.trim().orEmpty()
                        if (isUsableLanIpv4(ip)) result.add(ip)
                    }
                }
            }
        } catch (_: Exception) {}
        return result.toList()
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
                    val lostName = serviceInfo.serviceName
                    synchronized(discoveredLanHosts) {
                        val keysToRemove = discoveredLanHosts.entries.filter { it.value.name == lostName && it.value.source == "nsd" }.map { it.key }
                        for (k in keysToRemove) discoveredLanHosts.remove(k)
                    }
                    pushDiscoveredMacsToWeb()
                }
                override fun onServiceFound(serviceInfo: NsdServiceInfo) {
                    if (!serviceInfo.serviceType.contains("_jackyun._tcp")) return
                    try {
                        mgr.resolveService(serviceInfo, object : NsdManager.ResolveListener {
                            override fun onResolveFailed(info: NsdServiceInfo, errorCode: Int) {}
                            override fun onServiceResolved(info: NsdServiceInfo) {
                                val hostPort = if (info.port > 0) info.port else 45820
                                if (hostPort != 45820) return
                                val scheme = if (info.attributes?.get("scheme")?.toString(Charsets.UTF_8) == "https") "https" else "http"
                                val tlsHost = info.attributes?.get("tlsHost")?.toString(Charsets.UTF_8).orEmpty()
                                val txtLanIp = try {
                                    info.attributes?.get("lanIp")?.let { String(it, Charsets.UTF_8).trim() }
                                } catch (_: Exception) {
                                    null
                                }
                                val resolvedAddr = info.host?.hostAddress?.substringBefore("%")?.trim()
                                val candidates = linkedSetOf<String>()
                                if (isUsableLanIpv4(txtLanIp)) candidates.add(txtLanIp!!)
                                if (isUsableLanIpv4(resolvedAddr)) candidates.add(resolvedAddr!!)
                                val urls = linkedSetOf<String>()
                                if (scheme == "https" && tlsHost.isNotBlank()) {
                                    val base = normalizeLanHostBaseUrl("https://$tlsHost:$hostPort")
                                    if (base.isNotEmpty()) urls.add(base)
                                }
                                for (ip in candidates) urls.add("$scheme://$ip:$hostPort")
                                val svcName = info.serviceName.ifBlank { "Mac 主机" }
                                ioExecutor.execute {
                                    for (url in urls) {
                                        val ping = probeLanPing(url, 1500)
                                        if (ping != null) {
                                            recordVerifiedLanHost(svcName, url, ping, "nsd")
                                            break
                                        }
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
     * Fast parallel active subnet + hotspot probe (24 workers, 800ms timeout) so nearby Macs
     * on Wi-Fi, campus LAN, or Personal Hotspots are discovered automatically with zero IP entry.
     */
    private fun probeHotspotLanHosts(onDone: (() -> Unit)? = null) {
        if (!hotspotScanInFlight.compareAndSet(false, true)) {
            if (onDone != null) runOnUiThread { onDone() }
            return
        }
        ioExecutor.execute {
            val pool = Executors.newFixedThreadPool(24)
            try {
                val priorityCandidates = linkedSetOf<String>()
                val subnetCandidates = linkedSetOf<String>()

                val savedMac = normalizeLanHostBaseUrl(prefs.getString(KEY_MAC_LAN_URL, "").orEmpty())
                if (savedMac.isNotEmpty()) priorityCandidates.add(savedMac)
                val savedServer = prefs.getString(KEY_SERVER_URL, "").orEmpty().trim()
                if (savedServer.contains(":45820")) {
                    val base = normalizeLanHostBaseUrl(savedServer)
                    if (base.isNotEmpty()) priorityCandidates.add(base)
                }

                // Read device's own Wi-Fi / LAN IPv4 addresses and build active /24 subnet targets
                val localIps = getLocalPrivateIpv4Addresses()
                val selfSet = localIps.toSet()
                for (ip in localIps) {
                    val prefix = ip.substringBeforeLast('.')
                    for (hot in intArrayOf(1, 2, 3, 4, 5, 6, 10, 100, 101)) {
                        val candidateIp = "$prefix.$hot"
                        if (candidateIp !in selfSet) priorityCandidates.add("http://$candidateIp:45820")
                    }
                    for (i in 1..254) {
                        val candidateIp = "$prefix.$i"
                        if (candidateIp !in selfSet) {
                            val url = "http://$candidateIp:45820"
                            if (url !in priorityCandidates) subnetCandidates.add(url)
                        }
                    }
                }

                // Mac Internet Sharing gateway + common Personal Hotspot subnets
                priorityCandidates.add("http://192.168.2.1:45820")
                for (i in 1..6) {
                    priorityCandidates.add("http://172.20.10.$i:45820")
                    priorityCandidates.add("http://192.168.43.$i:45820")
                    priorityCandidates.add("http://192.168.137.$i:45820")
                }

                val allTargets = priorityCandidates.toList() + subnetCandidates.toList()
                val latch = CountDownLatch(allTargets.size)
                for (baseUrl in allTargets) {
                    pool.execute {
                        try {
                            if (!isDestroyed) {
                                val json = probeLanPing(baseUrl, 800)
                                if (json != null) {
                                    val name = json.optString("hostName", "Mac 主机").ifBlank { "Mac 主机" }
                                    recordVerifiedLanHost(name, baseUrl, json, "probe")
                                }
                            }
                        } finally {
                            latch.countDown()
                        }
                    }
                }
                latch.await(12, TimeUnit.SECONDS)
                pushDiscoveredMacsToWeb()
            } catch (_: Exception) {
            } finally {
                pool.shutdownNow()
                hotspotScanInFlight.set(false)
                if (onDone != null) runOnUiThread { onDone() }
            }
        }
    }

    private fun stopLanHostDiscovery() {
        synchronized(discoveredLanHosts) { discoveredLanHosts.clear() }
        val listener = nsdDiscoveryListener ?: return
        nsdDiscoveryListener = null
        try {
            nsdManager?.stopServiceDiscovery(listener)
        } catch (_: Exception) {}
    }

    override fun onDestroy() {
        super.onDestroy()
        foregroundActive = false
        connectionHandler.removeCallbacksAndMessages(null)
        voiceView = null
        voiceUrl = null
        networkCallback?.let { cb ->
            try {
                val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
                cm.unregisterNetworkCallback(cb)
            } catch (_: Exception) {}
        }
        dropDownloadReceiver?.let { receiver ->
            try { unregisterReceiver(receiver) } catch (_: Exception) {}
            dropDownloadReceiver = null
        }
        ioExecutor.shutdownNow()
        if (::rootContainer.isInitialized) disposeDepartingOfflineView()
        if (::webView.isInitialized) {
            webView.removeJavascriptInterface("JackYunAndroid")
            (webView.parent as? ViewGroup)?.removeView(webView)
            webView.destroy()
        }
    }

    private fun registerNetworkRecoveryCallback() {
        try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val cb = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    // Keep the open card, task or timer intact on network handoffs.
                    scheduleConnectionCheck(600)
                    runOnUiThread {
                        if (!foregroundActive || isDestroyed) return@runOnUiThread
                        notifyOfflineNetworkAvailable()
                        if (nsdDiscoveryListener != null) {
                            stopLanHostDiscovery()
                            startLanHostDiscovery()
                        } else probeHotspotLanHosts()
                    }
                }
                override fun onLost(network: Network) { scheduleConnectionCheck(600) }
                override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
                    scheduleConnectionCheck(1500)
                }
            }
            cm.registerDefaultNetworkCallback(cb)
            networkCallback = cb
        } catch (_: Exception) {}
    }

    /** Single-flight foreground recovery. Never navigate away from an active learning session. */
    private fun scheduleConnectionCheck(delayMs: Long) {
        connectionHandler.post {
            if (!foregroundActive || isDestroyed) return@post
            connectionHandler.removeCallbacks(reconnectTick)
            nextRetryAt = System.currentTimeMillis() + delayMs
            connectionHandler.postDelayed(reconnectTick, delayMs)
        }
    }

    private fun setConnectionState(state: String, code: String) {
        synchronized(connectionLock) {
            connectionCheckedAt = System.currentTimeMillis()
            if (connectionState != state || connectionEvents.isEmpty() || connectionEvents.last().optString("code") != code) {
                connectionState = state
                connectionEvents.addLast(JSONObject().put("at", connectionCheckedAt).put("state", state).put("code", code))
                while (connectionEvents.size > 40) connectionEvents.removeFirst()
            }
        }
        runOnUiThread {
            if (!isDestroyed && ::webView.isInitialized && offlineWebViewMode) {
                webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('jackyun-connection-state',{detail:JSON.parse(${JSONObject.quote(connectionDiagnostics())})}));", null)
            }
        }
    }

    private fun connectionDiagnostics(): String = synchronized(connectionLock) {
        val syncing = syncActivityCount.get() > 0 || rememberedSyncInFlight.get()
        JSONObject().put("state", if (syncing) "syncing" else connectionState)
            .put("syncing", syncing)
            .put("paired", !prefs.getString(KEY_MAC_LAN_URL, "").isNullOrBlank())
            .put("attempts", connectionAttempts)
            .put("nextRetrySec", ((nextRetryAt - System.currentTimeMillis()).coerceAtLeast(0L) + 999) / 1000)
            .put("checkedAt", connectionCheckedAt).put("route", connectionRoute)
            .put("webStage", routeGuardStage)
            .put("events", JSONArray(connectionEvents.toList()))
            .toString()
    }

    private fun shareConnectionDiagnostics() {
        runOnUiThread {
            if (isDestroyed) return@runOnUiThread
            val text = "JackYun Android ${BuildConfig.VERSION_NAME} · SDK ${Build.VERSION.SDK_INT}\n" +
                JSONObject(connectionDiagnostics()).toString(2)
            startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, text)
            }, "分享脱敏连接诊断"))
        }
    }

    private fun checkRememberedConnection() {
        if (!foregroundActive || isDestroyed || !recoveryInFlight.compareAndSet(false, true)) return
        val saved = normalizeLanHostBaseUrl(prefs.getString(KEY_MAC_LAN_URL, "").orEmpty())
        if (saved.isEmpty()) {
            recoveryInFlight.set(false)
            connectionAttempts = 0
            setConnectionState("idle", "not-paired")
            return
        }
        if (rememberedSyncInFlight.get() || syncActivityCount.get() > 0) {
            recoveryInFlight.set(false)
            scheduleConnectionCheck(5000)
            return
        }
        val previous = connectionState
        if (previous != "connected") setConnectionState("checking", "probe")
        ioExecutor.execute {
            try {
                val base = findRememberedMac()
                val connected = base.isNotEmpty()
                val status = if (connected) "connected" else if (pairedSessionCookie(saved).isEmpty()) "auth-required" else "offline"
                if (connected) connectionAttempts = 0 else connectionAttempts += 1
                setConnectionState(status, if (connected) "authenticated" else if (status == "auth-required") "missing-session" else "not-reachable")
                if (connected) {
                    syncPendingScansToMac(base)
                    scheduleDropPoll(500L)
                }
                if (connected && (previous != "connected" || saved != base)) notifyOfflineNetworkAvailable()
            } finally {
                recoveryInFlight.set(false)
                val delay = if (connectionAttempts == 0) 25000L else (2000L shl (connectionAttempts - 1).coerceIn(0, 4)).coerceAtMost(30000)
                scheduleConnectionCheck(delay)
            }
        }
    }

    private fun notifyOfflineNetworkAvailable() {
        runOnUiThread {
            if (foregroundActive && !isDestroyed && ::webView.isInitialized && webView.url?.startsWith(offlineFallbackUrl) == true) {
                webView.evaluateJavascript("window.__JACKYUN_NETWORK_AVAILABLE__ && window.__JACKYUN_NETWORK_AVAILABLE__()", null)
            }
        }
    }

    private fun offlineShortcutUrl(intent: Intent?): String? {
        val uri = intent?.data ?: return null
        if (uri.scheme != "jackyun" || uri.host != "open") return null
        return when (uri.pathSegments.firstOrNull()) {
            "cue" -> "$offlineFallbackUrl#cue"
            "tasks" -> "$offlineFallbackUrl#tasks"
            "focus" -> "$offlineFallbackUrl#focus"
            else -> null
        }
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
            canonicalOfflineLocation(raw)?.let { return it }
            if (isValidHttpUrl(raw)) return raw
        }
        return resolveTargetUrl()
    }

    private fun handleShortcutActions(intent: Intent?) {
        val uri = intent?.data ?: return
        if (uri.scheme == "jackyun" && uri.host == "mac-hub") {
            rootContainer.postDelayed({ showMacConnectHubDialog() }, 350L)
        } else if (uri.scheme == "jackyun" && uri.host == "join") {
            rootContainer.postDelayed({ connectByQrUrl(uri.toString()) }, 350L)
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

    // A compact, native JackYun connection surface. The workspace remains visible
    // underneath; unlike the old opaque full-screen guard this cannot hide a painted page.
    private fun buildRouteGuard(): FrameLayout = FrameLayout(this).apply {
        visibility = View.GONE
        isClickable = false
        val card = LinearLayout(this@MainActivity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dpToPx(18), dpToPx(16), dpToPx(18), dpToPx(14))
            background = GradientDrawable(GradientDrawable.Orientation.TL_BR,
                intArrayOf(Color.parseColor("#24263D"), Color.parseColor("#161824"))).apply {
                cornerRadius = dpToPx(22).toFloat()
                setStroke(dpToPx(1), Color.parseColor("#424761"))
            }
            elevation = dpToPx(8).toFloat()
        }
        val header = LinearLayout(this@MainActivity).apply {
            gravity = Gravity.CENTER_VERTICAL
            orientation = LinearLayout.HORIZONTAL
        }
        routeGuardSpinner = ProgressBar(this@MainActivity).apply {
            isIndeterminate = true
            indeterminateTintList = android.content.res.ColorStateList.valueOf(Color.parseColor("#9CA8FF"))
        }
        header.addView(routeGuardSpinner, LinearLayout.LayoutParams(dpToPx(22), dpToPx(22)).apply {
            marginEnd = dpToPx(12)
        })
        routeGuardTitle = TextView(this@MainActivity).apply {
            text = "连接工作台"
            textSize = 17f
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.parseColor("#F5F5F7"))
        }
        header.addView(routeGuardTitle, LinearLayout.LayoutParams(0, -2, 1f))
        card.addView(header)
        routeGuardMessage = TextView(this@MainActivity).apply {
            textSize = 13f
            setTextColor(Color.parseColor("#B0B8D2"))
            setPadding(0, dpToPx(10), 0, dpToPx(10))
        }
        card.addView(routeGuardMessage)
        fun action(label: String, primary: Boolean = false, onClick: () -> Unit): Button =
            Button(this@MainActivity).apply {
                text = label
                isAllCaps = false
                textSize = 13f
                setTextColor(Color.parseColor(if (primary) "#151827" else "#E5E9FA"))
                backgroundTintList = null
                background = GradientDrawable().apply {
                    setColor(Color.parseColor(if (primary) "#A0ACFF" else "#30344A"))
                    cornerRadius = dpToPx(12).toFloat()
                    if (!primary) setStroke(dpToPx(1), Color.parseColor("#454C66"))
                }
                minHeight = dpToPx(44)
                minimumHeight = dpToPx(44)
                setPadding(dpToPx(10), 0, dpToPx(10), 0)
                setOnClickListener { onClick() }
            }
        val actions = LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL }
        fun addAction(button: Button) {
            actions.addView(button, LinearLayout.LayoutParams(0, dpToPx(44), 1f).apply {
                marginEnd = dpToPx(4)
                marginStart = dpToPx(4)
            })
        }
        addAction(action("返回离线", true) { openWebLocation(offlineFallbackUrl) })
        addAction(action("连接诊断") { showMacConnectHubDialog() })
        card.addView(actions)
        routeGuardRetry = action("重新加载", true) { openWebLocation(routeGuardTarget.ifBlank { offlineFallbackUrl }) }
        routeGuardRetry.visibility = View.GONE
        card.addView(routeGuardRetry, LinearLayout.LayoutParams(-1, dpToPx(44)).apply { topMargin = dpToPx(8) })
        routeGuardCompatibility = action("使用兼容渲染") {
            useCompatibilityRendering = true
            webView.setLayerType(View.LAYER_TYPE_SOFTWARE, null)
            openWebLocation(routeGuardTarget.ifBlank { offlineFallbackUrl })
        }
        routeGuardCompatibility.visibility = View.GONE
        card.addView(routeGuardCompatibility, LinearLayout.LayoutParams(-1, dpToPx(44)).apply { topMargin = dpToPx(8) })
        val width = minOf(dpToPx(420), resources.displayMetrics.widthPixels - dpToPx(32)).coerceAtLeast(dpToPx(200))
        addView(card, FrameLayout.LayoutParams(width, -2, Gravity.TOP or Gravity.CENTER_HORIZONTAL).apply {
            topMargin = dpToPx(16)
        })
    }

    private fun disposeDepartingOfflineView() {
        val previous = departingOfflineView ?: return
        departingOfflineView = null
        previous.stopLoading()
        previous.removeJavascriptInterface("JackYunAndroid")
        rootContainer.removeView(previous)
        previous.destroy()
    }

    private fun startRouteGuard(view: WebView, target: String, offline: Boolean) {
        if (!::routeGuardPanel.isInitialized || view !== webView) return
        val token = ++routeGuardToken
        routeGuardTarget = target
        routeGuardPending = true
        routeGuardCommitted = false
        routeGuardStarted = false
        routeGuardStage = "navigation"
        routeGuardTitle.text = if (offline) "打开学习工作台" else "连接 Mac 工作台"
        routeGuardMessage.text = if (offline) "正在读取本地缓存" else "配对完成，正在打开实时工作区"
        routeGuardSpinner.visibility = View.VISIBLE
        routeGuardRetry.visibility = View.GONE
        routeGuardCompatibility.visibility = View.GONE
        routeGuardPanel.isClickable = departingOfflineView != null
        routeGuardPanel.visibility = View.VISIBLE
        routeGuardPanel.bringToFront()
        fun active() = !isDestroyed && view === webView && routeGuardToken == token && routeGuardPending
        val limit = if (offline) 8000L else 15000L
        rootContainer.postDelayed({
            if (active()) failRouteGuard(view,
                if (offline) "本地工作台未能启动，请重试。" else "Mac 页面未完成加载（$routeGuardStage），已保留本地学习记录。",
                "render-timeout-$routeGuardStage")
        }, limit)
        val readiness = """(function(){try{
            if(document.readyState==='loading')return false;
            if(window.location.hostname==='appassets.androidplatform.net')return window.__JACKYUN_OFFLINE_READY__===true;
            var m=document.querySelector('[data-jy-mobile-workbench]');
            if(m){var r=m.getAttribute('data-jy-mobile-ready');return r==='ready'||r===null;}
            if(location.pathname==='/m')return !!document.querySelector('main h1,main button') && (document.body.innerText||'').trim().length>15;
            return !!document.body && (document.body.innerText||'').trim().length>15 &&
              !document.querySelector('main[aria-busy="true"]:empty');
            }catch(e){return false;}})()""".trimIndent()
        fun finish() {
            if (!active()) return
            routeGuardPending = false
            routeGuardStage = "ready"
            disposeDepartingOfflineView()
            routeGuardPanel.visibility = View.GONE
            routeGuardPanel.isClickable = false
            progressBar.visibility = View.GONE
            dismissSplashOverlay()
            if (offline && liveFailureNotice.isNotEmpty()) {
                val notice = liveFailureNotice
                liveFailureNotice = ""
                view.evaluateJavascript("window.__JACKYUN_LIVE_FAILURE__ && window.__JACKYUN_LIVE_FAILURE__(${JSONObject.quote(notice)})", null)
            }
            android.util.Log.i("JackYunWebView", if (offline) "offline-ready" else "remote-ready")
        }
        fun poll() {
            if (!active()) return
            // Visual-state callbacks can be withheld when a WebView surface is
            // occluded or the emulator compositor is stalled. A committed document
            // or a started navigation with the correct origin and hydrated DOM is
            // enough to reveal it; do not wait indefinitely for compositor callbacks.
            val current = view.url.orEmpty()
            val currentUri = Uri.parse(current)
            val targetUri = Uri.parse(target)
            val matching = if (offline) canonicalOfflineLocation(current) != null
                else currentUri.scheme == targetUri.scheme && currentUri.host == targetUri.host && currentUri.port == targetUri.port
            if ((!routeGuardStarted && !routeGuardCommitted) || !matching) {
                rootContainer.postDelayed({ poll() }, 350L)
                return
            }
            try {
                view.evaluateJavascript(readiness) { result ->
                    if (!active()) return@evaluateJavascript
                    if (result == "true") finish()
                    else rootContainer.postDelayed({ poll() }, 350L)
                }
            } catch (_: Exception) { rootContainer.postDelayed({ poll() }, 350L) }
        }
        rootContainer.postDelayed({ poll() }, 350L)
    }

    private fun failRouteGuard(view: WebView, message: String, code: String) {
        if (isDestroyed || view !== webView || !::routeGuardPanel.isInitialized) return
        ++routeGuardToken
        routeGuardPending = false
        progressBar.visibility = View.GONE
        dismissSplashOverlay()
        setConnectionState("sync-error", code)
        android.util.Log.w("JackYunWebView", code)
        // A failed Mac launch must never strand the user behind a loading screen.
        if (!offlineWebViewMode && normalizeLanHostBaseUrl(routeGuardTarget).isNotEmpty()) {
            liveFailureNotice = "$message ($code)"
            disposeDepartingOfflineView()
            openWebLocation(offlineFallbackUrl)
            return
        }
        disposeDepartingOfflineView()
        routeGuardTitle.text = "暂时无法加载"
        routeGuardMessage.text = message
        routeGuardSpinner.visibility = View.GONE
        routeGuardRetry.visibility = View.VISIBLE
        routeGuardCompatibility.visibility = if (useCompatibilityRendering) View.GONE else View.VISIBLE
        routeGuardPanel.isClickable = false
        routeGuardPanel.visibility = View.VISIBLE
        routeGuardPanel.bringToFront()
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
        return when {
            widthDp >= 840 -> "tablet"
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
                root.style.setProperty('--jy-safe-top', '0px');
                root.style.setProperty('--jy-safe-bottom', '0px');
                root.style.setProperty('--jy-safe-left', '0px');
                root.style.setProperty('--jy-safe-right', '0px');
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

    private fun createWorkspaceWebView(): WebView = WebView(this).apply {
        setBackgroundColor(Color.parseColor(when (activeThemeName) {
            "light" -> LIGHT_BG
            "gray" -> GRAY_BG
            else -> OBSIDIAN_BG
        }))
        // Let WebView choose its compositor. Forcing a hardware layer can leave
        // a black surface on virtual Android GPUs (including emulators).
        if (useCompatibilityRendering) setLayerType(View.LAYER_TYPE_SOFTWARE, null)
        overScrollMode = View.OVER_SCROLL_NEVER
        isVerticalScrollBarEnabled = false
        isHorizontalScrollBarEnabled = false
    }

    private fun isBundledOfflineAsset(uri: Uri, allowPageOnly: Boolean = false): Boolean {
        if (uri.scheme != "https" || uri.host != ASSET_HOST || uri.port != -1 ||
            uri.userInfo != null || uri.encodedQuery != null) return false
        return uri.encodedPath in if (allowPageOnly) listOf("/assets/www/offline.html")
            else listOf("/assets/www/offline.html", "/assets/www/offline-model.js", "/assets/www/offline-layout.css")
    }

    private fun canonicalOfflineLocation(raw: String): String? {
        val uri = Uri.parse(raw)
        // Older shortcuts may still contain file:///android_asset paths. Rewrite
        // only this exact document to the bundled HTTPS origin, preserving its tab.
        if (uri.scheme == "file" && uri.host.isNullOrEmpty() && uri.encodedQuery == null &&
            uri.encodedPath == "/android_asset/www/offline.html") {
            return Uri.parse(offlineFallbackUrl).buildUpon().encodedFragment(uri.encodedFragment).build().toString()
        }
        return raw.takeIf { isBundledOfflineAsset(uri, allowPageOnly = true) }
    }

    // A separate, restricted WebView lifetime for local personal data. Remote pages
    // never receive an offline-capable bridge, including during navigation/iframe races.
    private fun openWebLocation(url: String) {
        routeGeneration.incrementAndGet()
        connectionRoute = if (canonicalOfflineLocation(url) != null) "offline" else "online"
        voiceView = null
        voiceUrl = null
        val bundledUrl = canonicalOfflineLocation(url)
        val offline = bundledUrl != null
        if (offline != offlineWebViewMode) {
            exitCustomVideoFullscreen()
            filePathCallback?.onReceiveValue(null)
            filePathCallback = null
            pendingCameraUri = null
            disposeDepartingOfflineView()
            val previous = webView
            previous.stopLoading()
            if (!offline && offlineWebViewMode) {
                // Keep the actual local workspace on screen until the remote
                // document commits. The two origins still have separate bridges.
                previous.evaluateJavascript("window.__JACKYUN_PREPARE_LIVE__ && window.__JACKYUN_PREPARE_LIVE__()", null)
                previous.onPause()
                departingOfflineView = previous
            } else {
                previous.removeJavascriptInterface("JackYunAndroid")
                rootContainer.removeView(previous)
                previous.destroy()
            }
            offlineWebViewMode = offline
            webView = createWorkspaceWebView()
            rootContainer.addView(webView, 0, FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
            configureCookies()
            configureWebView(assetLoader, offlineOnly = offline)
            configureDownloads()
        }
        val target = bundledUrl ?: url
        startRouteGuard(webView, target, offline)
        webView.settings.cacheMode = if (offline) WebSettings.LOAD_DEFAULT else WebSettings.LOAD_NO_CACHE
        webView.loadUrl(target)
    }

    private fun configureCookies() {
        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, !offlineWebViewMode)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView(assetLoader: WebViewAssetLoader, offlineOnly: Boolean) {
        val boundWebView = webView
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = !offlineOnly
            allowContentAccess = !offlineOnly
            javaScriptCanOpenWindowsAutomatically = !offlineOnly
            setSupportMultipleWindows(false)
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = false
            displayZoomControls = false
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = if (offlineOnly) WebSettings.MIXED_CONTENT_NEVER_ALLOW else WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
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

        webView.addJavascriptInterface(JackYunBridge(offlineOnly), "JackYunAndroid")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                if (!offlineOnly && request.url.host == ASSET_HOST) {
                    return WebResourceResponse("text/plain", "utf-8", 403, "Forbidden",
                        mapOf("Cache-Control" to "no-store"), ByteArrayInputStream(ByteArray(0)))
                }
                if (offlineOnly) {
                    if (!isBundledOfflineAsset(request.url) ||
                        (request.isForMainFrame && !isBundledOfflineAsset(request.url, allowPageOnly = true))) {
                        return WebResourceResponse("text/plain", "utf-8", 403, "Forbidden",
                            mapOf("Cache-Control" to "no-store"), ByteArrayInputStream(ByteArray(0)))
                    }
                }
                val localResponse = assetLoader.shouldInterceptRequest(request.url)
                if (offlineOnly && localResponse == null) {
                    return WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                        mapOf("Cache-Control" to "no-store"), ByteArrayInputStream(ByteArray(0)))
                }
                return localResponse
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                if (view !== webView) return true
                val uri = request.url ?: return false
                if (offlineOnly) return !request.isForMainFrame || !isBundledOfflineAsset(uri, allowPageOnly = true)
                if (isBundledOfflineAsset(uri, allowPageOnly = true)) {
                    if (request.isForMainFrame) openWebLocation(uri.toString())
                    return true
                }
                val scheme = uri.scheme?.lowercase().orEmpty()
                if (scheme != "http" && scheme != "https") {
                    return openExternalIntent(uri)
                }
                if (shouldStayInApp(uri.host.orEmpty())) {
                    return false
                }
                return openExternalIntent(uri)
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                super.onPageStarted(view, url, favicon)
                if (view !== webView || url.isNullOrBlank()) return
                if (!routeGuardPending && routeGuardPanel.visibility != View.VISIBLE) startRouteGuard(view, url, offlineOnly)
                routeGuardCommitted = false
                routeGuardStarted = true
                routeGuardStage = "document-requested"
                android.util.Log.i("JackYunWebView", "document-started")
            }

            override fun onPageCommitVisible(view: WebView, url: String?) {
                super.onPageCommitVisible(view, url)
                if (view !== webView) return
                routeGuardCommitted = true
                routeGuardStage = "document-committed"
                if (routeGuardPending) {
                    disposeDepartingOfflineView()
                    routeGuardPanel.isClickable = false
                    routeGuardMessage.text = if (offlineOnly) "本地数据正在初始化" else "页面已加载，正在初始化功能"
                }
                dismissSplashOverlay()
            }

            override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                if (view !== webView) return
                routeGuardCommitted = true
                if (routeGuardPending) routeGuardStage = "document-finished"
                progressBar.visibility = View.GONE
                dismissSplashOverlay()
                CookieManager.getInstance().flush()
                if (url != null) finishQrPairingIfNeeded(url)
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
                if (view !== webView) return
                if (!request.isForMainFrame) {
                    if (routeGuardPending && request.url.path.orEmpty().startsWith("/_next/static/")) routeGuardStage = "asset-network-${error.errorCode}"
                    return
                }
                failRouteGuard(view, if (offlineOnly) "无法加载本地工作台。请重新加载。" else "Mac 网页加载失败（网络错误 ${error.errorCode}）。可重试或返回离线。", "main-frame-error-${error.errorCode}")
            }

            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, errorResponse: WebResourceResponse) {
                if (view !== webView) return
                if (request.isForMainFrame) failRouteGuard(view,
                    "页面返回 HTTP ${errorResponse.statusCode}。可重试或返回离线。", "http-${errorResponse.statusCode}")
                else if (routeGuardPending && request.url.path.orEmpty().startsWith("/_next/static/")) {
                    routeGuardStage = "asset-http-${errorResponse.statusCode}"
                    android.util.Log.w("JackYunWebView", routeGuardStage)
                }
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                if (view !== webView) {
                    if (view === departingOfflineView) {
                        departingOfflineView = null
                        rootContainer.removeView(view)
                        view.destroy()
                    }
                    return true
                }
                ++routeGuardToken
                routeGuardPending = false
                disposeDepartingOfflineView()
                rootContainer.removeView(view)
                view.removeJavascriptInterface("JackYunAndroid")
                view.destroy()
                offlineWebViewMode = true
                webView = createWorkspaceWebView()
                rootContainer.addView(webView, 0, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
                configureCookies()
                configureWebView(assetLoader, offlineOnly = true)
                configureDownloads()
                openWebLocation(offlineFallbackUrl)
                Toast.makeText(this@MainActivity, "网页渲染进程已退出，已尝试恢复离线工作台。", Toast.LENGTH_LONG).show()
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: android.webkit.ConsoleMessage): Boolean {
                if (message.messageLevel() == android.webkit.ConsoleMessage.MessageLevel.ERROR) {
                    val category = when {
                        message.message().contains("ChunkLoadError", true) -> "chunk-load-error"
                        message.message().contains("SyntaxError", true) -> "syntax-error"
                        message.message().contains("ReferenceError", true) -> "reference-error"
                        message.message().contains("TypeError", true) -> "type-error"
                        else -> "javascript-error"
                    }
                    if (routeGuardPending) routeGuardStage = category
                    android.util.Log.w("JackYunWebView", "$category at line ${message.lineNumber()}")
                }
                return super.onConsoleMessage(message)
            }

            override fun onProgressChanged(view: WebView, newProgress: Int) {
                super.onProgressChanged(view, newProgress)
                if (view !== webView) return
                if (newProgress in 1..99) {
                    progressBar.visibility = View.VISIBLE
                    progressBar.progress = newProgress
                } else {
                    progressBar.visibility = View.GONE
                }
            }

            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                if (view == null || offlineOnly || webView !== boundWebView) {
                    callback?.onCustomViewHidden()
                    return
                }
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
                if (webView === boundWebView) exitCustomVideoFullscreen()
            }

            override fun onPermissionRequest(request: PermissionRequest) {
                if (webView !== boundWebView) { request.deny(); return }
                val grants = request.resources
                if (offlineOnly) {
                    val onlyVideo = grants.isNotEmpty() && grants.all { it == PermissionRequest.RESOURCE_VIDEO_CAPTURE }
                    if (!onlyVideo) { request.deny(); return }
                }
                runOnUiThread {
                    if (webView !== boundWebView) { request.deny(); return@runOnUiThread }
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
                        pendingWebPermissionRequest = request
                        permissionLauncher.launch(missing.toTypedArray())
                    } else {
                        request.grant(grants)
                    }
                }
            }

            override fun onShowFileChooser(
                webView: WebView,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams
            ): Boolean {
                if (offlineOnly || webView !== boundWebView) return false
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
        val encodedCss = if (Uri.parse(view.url.orEmpty()).path == "/m") "" else encodedDesignCss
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

    private fun enqueueDownload(url: String, fileName: String, mimeType: String?, userAgent: String? = null): Long? {
        return try {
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
            val downloadId = dm.enqueue(request)
            Toast.makeText(this, "已开始下载：$fileName", Toast.LENGTH_SHORT).show()
            downloadId
        } catch (_: Exception) {
            openExternalIntent(Uri.parse(url))
            null
        }
    }

    private fun readPendingDropDownloads(): JSONObject {
        return try {
            JSONObject(prefs.getString(KEY_PENDING_DROP_DOWNLOADS, "{}") ?: "{}")
        } catch (_: Exception) {
            JSONObject()
        }
    }

    private fun writePendingDropDownloads(obj: JSONObject) {
        prefs.edit().putString(KEY_PENDING_DROP_DOWNLOADS, obj.toString()).apply()
    }

    private fun emitDropTransferUpdate(entry: JSONObject) {
        val payload = entry.toString()
        runOnUiThread {
            if (!isDestroyed && ::webView.isInitialized && offlineWebViewMode) {
                webView.evaluateJavascript(
                    "window.__onDropTransferUpdate && window.__onDropTransferUpdate(JSON.parse(${JSONObject.quote(payload)}));",
                    null
                )
            }
        }
    }

    private fun upsertPendingDropDownload(dropId: String, mutator: (JSONObject) -> Unit): JSONObject {
        val updated = synchronized(pendingDropLock) {
            val all = readPendingDropDownloads()
            val entry = all.optJSONObject(dropId) ?: JSONObject().put("id", dropId)
            mutator(entry)
            all.put(dropId, entry)
            writePendingDropDownloads(all)
            JSONObject(entry.toString())
        }
        emitDropTransferUpdate(updated)
        return updated
    }

    private fun registerDropDownloadReceiver() {
        if (dropDownloadReceiver != null) return
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                if (intent?.action != DownloadManager.ACTION_DOWNLOAD_COMPLETE) return
                val downloadId = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L)
                if (downloadId <= 0L) return
                val matchedDropId = synchronized(pendingDropLock) {
                    val all = readPendingDropDownloads()
                    val keys = all.keys()
                    var found: String? = null
                    while (keys.hasNext()) {
                        val k = keys.next()
                        val entry = all.optJSONObject(k) ?: continue
                        if (entry.optLong("downloadId", -1L) == downloadId) {
                            found = k
                            break
                        }
                    }
                    found
                } ?: return
                ioExecutor.execute { verifyAndAckDropDownload(matchedDropId, downloadId) }
            }
        }
        dropDownloadReceiver = receiver
        try {
            ContextCompat.registerReceiver(
                this,
                receiver,
                IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE),
                ContextCompat.RECEIVER_EXPORTED
            )
        } catch (_: Exception) {
            dropDownloadReceiver = null
        }
    }

    private fun resolveDownloadedFileSize(dm: DownloadManager, downloadId: Long, localUriRaw: String?): Long {
        try {
            dm.openDownloadedFile(downloadId)?.use { pfd ->
                if (pfd.statSize > 0L) return pfd.statSize
            }
        } catch (_: Exception) {}
        if (!localUriRaw.isNullOrBlank()) {
            try {
                val uri = Uri.parse(localUriRaw)
                if (uri.scheme == "file" && !uri.path.isNullOrBlank()) {
                    val file = File(uri.path!!)
                    if (file.exists() && file.length() > 0L) return file.length()
                } else {
                    contentResolver.openAssetFileDescriptor(uri, "r")?.use { afd ->
                        if (afd.length > 0L) return afd.length
                    }
                }
            } catch (_: Exception) {}
        }
        return -1L
    }

    private fun verifyAndAckDropDownload(dropId: String, downloadId: Long) {
        val dm = getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager ?: return
        val expectedBytes = synchronized(pendingDropLock) {
            readPendingDropDownloads().optJSONObject(dropId)?.optLong("expectedBytes", 0L) ?: 0L
        }
        val query = DownloadManager.Query().setFilterById(downloadId)
        try {
            dm.query(query)?.use { cursor ->
                if (!cursor.moveToFirst()) {
                    upsertPendingDropDownload(dropId) {
                        it.put("status", "failed")
                        it.put("error", "下载任务已取消或不存在")
                    }
                    return
                }
                val statusCol = cursor.getColumnIndex(DownloadManager.COLUMN_STATUS)
                val reasonCol = cursor.getColumnIndex(DownloadManager.COLUMN_REASON)
                val localUriCol = cursor.getColumnIndex(DownloadManager.COLUMN_LOCAL_URI)
                val status = if (statusCol >= 0) cursor.getInt(statusCol) else DownloadManager.STATUS_FAILED
                when (status) {
                    DownloadManager.STATUS_PENDING,
                    DownloadManager.STATUS_RUNNING,
                    DownloadManager.STATUS_PAUSED -> {
                        upsertPendingDropDownload(dropId) {
                            it.put("status", "downloading")
                            it.put("error", "")
                        }
                    }
                    DownloadManager.STATUS_SUCCESSFUL -> {
                        val localUri = if (localUriCol >= 0) cursor.getString(localUriCol) else null
                        val actualBytes = resolveDownloadedFileSize(dm, downloadId, localUri)
                        if (actualBytes <= 0L) {
                            upsertPendingDropDownload(dropId) {
                                it.put("status", "failed")
                                it.put("error", "下载文件为空或不存在")
                            }
                            return
                        }
                        if (expectedBytes > 0L && actualBytes != expectedBytes) {
                            upsertPendingDropDownload(dropId) {
                                it.put("status", "failed")
                                it.put("error", "文件校验失败（实际 $actualBytes / 预期 $expectedBytes 字节）")
                            }
                            return
                        }
                        upsertPendingDropDownload(dropId) {
                            it.put("status", "verified")
                            it.put("error", "")
                        }
                        ackMacDropItemAsync(dropId)
                    }
                    else -> {
                        val reason = if (reasonCol >= 0) cursor.getInt(reasonCol) else -1
                        upsertPendingDropDownload(dropId) {
                            it.put("status", "failed")
                            it.put("error", "下载失败（错误码 $reason）")
                        }
                    }
                }
            } ?: run {
                upsertPendingDropDownload(dropId) {
                    it.put("status", "failed")
                    it.put("error", "无法查询下载状态")
                }
            }
        } catch (e: Exception) {
            upsertPendingDropDownload(dropId) {
                it.put("status", "failed")
                it.put("error", e.message ?: "下载校验异常")
            }
        }
    }

    private fun reconcilePendingDropDownloads() {
        ioExecutor.execute {
            val snapshot = synchronized(pendingDropLock) {
                val all = readPendingDropDownloads()
                val list = mutableListOf<Triple<String, Long, String>>()
                val keys = all.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    val entry = all.optJSONObject(k) ?: continue
                    list.add(Triple(k, entry.optLong("downloadId", -1L), entry.optString("status", "")))
                }
                list
            }
            for ((dropId, downloadId, status) in snapshot) {
                when (status) {
                    "queued", "downloading" -> if (downloadId > 0L) verifyAndAckDropDownload(dropId, downloadId)
                    "verified" -> ackMacDropItemAsync(dropId)
                }
            }
        }
    }

    private fun configureBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (customVideoView != null) {
                    exitCustomVideoFullscreen()
                    return
                }
                if (::routeGuardPanel.isInitialized && routeGuardPanel.visibility == View.VISIBLE) {
                    openWebLocation(offlineFallbackUrl)
                    return
                }
                if (webView.canGoBack()) {
                    performHaptic("light")
                    webView.goBack()
                    return
                }
                if (!offlineWebViewMode) {
                    openWebLocation(offlineFallbackUrl)
                    return
                }
                // Let in-page offline modals close cleanly on Back before prompting to exit
                webView.evaluateJavascript(
                    "(function(){var m=document.querySelector('.modal.open,[role=\"dialog\"]:not([hidden])');if(m){var btn=m.querySelector('[data-close],.close-btn,button[aria-label*=\"关闭\"]');if(btn){btn.click();return 'closed';}m.classList.remove('open');return 'closed';}return 'none';})()",
                ) { res ->
                    if (res?.contains("closed") != true) {
                        val now = System.currentTimeMillis()
                        if (now - lastBackPressedMs < 2000L) {
                            finish()
                        } else {
                            lastBackPressedMs = now
                            Toast.makeText(this@MainActivity, "再按一次退出 JackYun", Toast.LENGTH_SHORT).show()
                        }
                    }
                }
            }
        })
    }

    private fun resolveTargetUrl(): String {
        val custom = prefs.getString(KEY_SERVER_URL, "").orEmpty().trim()
        return if (isValidHttpUrl(custom)) custom else offlineFallbackUrl
    }

    private fun isPrivateLanHost(host: String): Boolean {
        val h = host.lowercase()
        if (h == "localhost" || h == "127.0.0.1" || h.endsWith(".local")) return true
        val octets = h.split(".").map { it.toIntOrNull() }
        if (octets.size != 4 || octets.any { it == null || it !in 0..255 }) return false
        if (octets[0] == 10 || (octets[0] == 192 && octets[1] == 168)) return true
        if (octets[0] == 172 && (octets[1] ?: -1) in 16..31) return true
        return false
    }

    private fun normalizeLanHostBaseUrl(raw: String): String {
        val clean = raw.trim().trimEnd('/')
        if (clean.isEmpty()) return ""
        val withScheme = if (isValidHttpUrl(clean)) clean else "http://$clean"
        return try {
            val uri = Uri.parse(withScheme)
            val host = uri.host?.trim().orEmpty()
            if (host.isEmpty() || !isPrivateLanHost(host) || uri.userInfo != null) return ""
            val scheme = if (uri.scheme == "https") "https" else "http"
            val port = when {
                uri.port == 45818 -> 45820 // Migrate legacy LocalDrop port to unified LAN Host port
                uri.port > 0 -> uri.port
                else -> 45820
            }
            if (port != 45820) return ""
            "$scheme://$host:$port"
        } catch (_: Exception) {
            ""
        }
    }

    private fun finishQrPairingIfNeeded(url: String) {
        val pending = pendingQrJoinBase
        val base = normalizeLanHostBaseUrl(url)
        val path = Uri.parse(url).path.orEmpty()
        if (pending.isEmpty() || pending != base || path in listOf("/__lan_join", "/__lan_login")) return
        val session = pairedSessionCookie(base)
        if (session.isEmpty()) return
        pendingQrJoinBase = ""
        ioExecutor.execute {
            val ping = probeLanPing(base, 1000)
            if (ping == null || (ping.optInt("resumeProofVersion") == 1 && !verifyPairedHost(base, session))) return@execute
            val summary = syncOfflinePackWithMac(base)
            if (!summary.optBoolean("ok")) {
                runOnUiThread { Toast.makeText(this, summary.optString("error", "配对后同步失败"), Toast.LENGTH_LONG).show() }
                return@execute
            }
            prefs.edit().putString(KEY_MAC_LAN_URL, base)
                .putString(KEY_SERVER_URL, adaptLandingUrl("$base/m"))
                .putBoolean(KEY_MAC_RESUME_PROOF, ping.optInt("resumeProofVersion") == 1).apply()
            runOnUiThread { Toast.makeText(this, "已配对 Mac 并缓存离线数据", Toast.LENGTH_SHORT).show() }
        }
    }

    private fun pairedSessionCookie(base: String): String {
        return CookieManager.getInstance().getCookie(base).orEmpty().split(';')
            .map { it.trim() }.firstOrNull { it.startsWith("jackyun_lan_session=") }
            ?.substringAfter('=').orEmpty().takeIf { Regex("^[a-f0-9]{48}$").matches(it) }.orEmpty()
    }

    private fun toHex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it.toInt() and 255) }

    private fun verifyPairedHost(base: String, session: String): Boolean {
        if (session.isEmpty()) return false
        var conn: HttpURLConnection? = null
        return try {
            val nonce = toHex(ByteArray(32).also { SecureRandom().nextBytes(it) })
            val fingerprint = toHex(MessageDigest.getInstance("SHA-256").digest(session.toByteArray(Charsets.UTF_8)))
            val verifier = Mac.getInstance("HmacSHA256").apply {
                init(SecretKeySpec(session.toByteArray(Charsets.UTF_8), "HmacSHA256"))
            }
            val expected = toHex(verifier.doFinal("jackyun-lan-resume-v1:$nonce".toByteArray(Charsets.UTF_8)))
            conn = (URL("$base/__lan_resume_proof").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"; instanceFollowRedirects = false
                connectTimeout = 1200; readTimeout = 1200; useCaches = false
                setRequestProperty("X-JackYun-Session-Hash", fingerprint)
                setRequestProperty("X-JackYun-Nonce", nonce)
            }
            if (conn.responseCode != 200) false else {
                val body = JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
                body.optBoolean("ok") && MessageDigest.isEqual(
                    body.optString("proof").toByteArray(Charsets.UTF_8), expected.toByteArray(Charsets.UTF_8))
            }
        } catch (_: Exception) { false }
        finally { conn?.disconnect() }
    }

    // Only migrate an existing session when the new address proves possession of that
    // session. HTTPS uses platform certificate validation; NEVER downgrade to HTTP.
    private fun resumePairedHost(saved: String, candidate: String): Boolean {
        if (saved.isEmpty() || candidate.isEmpty() || Uri.parse(saved).scheme != Uri.parse(candidate).scheme) return false
        val session = pairedSessionCookie(saved)
        val ping = probeLanPing(candidate, 900) ?: return false
        if (session.isEmpty()) return false
        if (ping.optInt("resumeProofVersion") != 1) {
            return saved == candidate && !prefs.getBoolean(KEY_MAC_RESUME_PROOF, false)
        }
        if (!verifyPairedHost(candidate, session)) return false
        if (saved != candidate) {
            CookieManager.getInstance().setCookie(candidate,
                "jackyun_lan_session=$session; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800" +
                    if (candidate.startsWith("https://")) "; Secure" else "")
            CookieManager.getInstance().flush()
        }
        return true
    }

    private fun findRememberedMac(): String = synchronized(routeRecoveryLock) {
        val saved = normalizeLanHostBaseUrl(prefs.getString(KEY_MAC_LAN_URL, "").orEmpty())
        if (saved.isEmpty()) return@synchronized ""
        val candidates = linkedSetOf(saved)
        synchronized(discoveredLanHosts) { candidates.addAll(discoveredLanHosts.values.map { it.url }) }
        for (candidate in candidates) {
            if (!resumePairedHost(saved, candidate)) continue
            if (normalizeLanHostBaseUrl(prefs.getString(KEY_MAC_LAN_URL, "").orEmpty()) != saved) return@synchronized ""
            if (candidate != saved) {
                val configured = prefs.getString(KEY_SERVER_URL, "").orEmpty()
                val editor = prefs.edit().putString(KEY_MAC_LAN_URL, candidate)
                if (normalizeLanHostBaseUrl(configured) == saved) {
                    val path = Uri.parse(configured).encodedPath.orEmpty()
                    editor.putString(KEY_SERVER_URL, adaptLandingUrl(candidate + path))
                }
                editor.apply()
            }
            if (candidate != saved) prefs.edit().putBoolean(KEY_MAC_RESUME_PROOF, true).apply()
            return@synchronized candidate
        }
        ""
    }

    private fun openPreferredWorkspace() {
        // Make the offline workbench immediately available, even before discovery.
        loadPortalUrl(offlineFallbackUrl)
        if (readOfflineFile("offline_pack.json").isNotEmpty()) return
        val generation = routeGeneration.get()
        ioExecutor.execute {
            val remembered = try { findRememberedMac() } catch (_: Exception) { "" }
            val synced = if (remembered.isNotEmpty()) try { syncOfflinePackWithMac(remembered).optBoolean("ok") } catch (_: Exception) { false } else false
            runOnUiThread {
                if (synced && !isDestroyed && generation == routeGeneration.get() && offlineWebViewMode)
                    openWebLocation(adaptLandingUrl("$remembered/m"))
            }
        }
    }

    private fun adaptLandingUrl(raw: String): String {
        val uri = Uri.parse(raw)
        if (uri.path !in listOf("", "/", "/m", "/dashboard") || uri.port != 45820) return raw
        // /m is now responsive for phones, tablets and foldables; the desktop
        // dashboard is a heavier, separate route and should only be explicit.
        return uri.buildUpon().path("/m").encodedFragment(uri.encodedFragment).build().toString()
    }

    private fun loadPortalUrl(url: String) {
        val generation = routeGeneration.incrementAndGet()
        val target = url.trim()
        val offline = canonicalOfflineLocation(target)
        if (offline != null) {
            dismissSplashOverlay()
            openWebLocation(offline)
            return
        }
        if (!isNetworkAvailable() && !target.contains(":45820")) {
            dismissSplashOverlay()
            openWebLocation(offlineFallbackUrl)
            return
        }
        val uri = try { Uri.parse(target) } catch (_: Exception) { null }
        val host = uri?.host.orEmpty()
        val isLanTarget = isPrivateLanHost(host) || target.contains(":45820")
        if (isLanTarget) {
            val baseUrl = normalizeLanHostBaseUrl(target)
            if (baseUrl.isNotEmpty()) {
                // An explicit user-opened pairing QR may establish a new browser session.
                // No cached credentials are sent to a different origin prior to proof.
                if (uri?.path == "/__lan_join" && Regex("^[a-f0-9]{36}$").matches(uri.getQueryParameter("token").orEmpty())) {
                    pendingQrJoinBase = baseUrl
                    openWebLocation(target)
                    return
                }
                ioExecutor.execute {
                    val saved = normalizeLanHostBaseUrl(prefs.getString(KEY_MAC_LAN_URL, "").orEmpty())
                    val recovered = if (saved == baseUrl) findRememberedMac() else ""
                    val synced = if (recovered.isNotEmpty()) syncOfflinePackWithMac(recovered) else null
                    runOnUiThread {
                        if (isDestroyed || routeGeneration.get() != generation) return@runOnUiThread
                        if (recovered.isNotEmpty() && synced?.optBoolean("ok") == true) {
                            webView.settings.cacheMode = WebSettings.LOAD_DEFAULT
                            val targetUri = Uri.parse(target)
                            val resolvedTarget = recovered + targetUri.encodedPath.orEmpty() +
                                (targetUri.encodedQuery?.let { "?$it" } ?: "") +
                                (targetUri.encodedFragment?.let { "#$it" } ?: "")
                            openWebLocation(adaptLandingUrl(resolvedTarget))
                        } else {
                            dismissSplashOverlay()
                            openWebLocation(offlineFallbackUrl)
                            Toast.makeText(
                                this@MainActivity,
                                synced?.optString("error", "Mac 暂未连接") ?: "Mac 暂未连接，已打开离线工作台",
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                    }
                }
                return
            }
        }
        webView.settings.cacheMode = WebSettings.LOAD_DEFAULT
        openWebLocation(adaptLandingUrl(target))
    }

    private fun shouldStayInApp(host: String): Boolean {
        val h = host.lowercase()
        if (h.isEmpty()) return true
        if (h == PORTAL_HOST || h.endsWith(".$PORTAL_HOST")) return true
        if (h == ASSET_HOST) return true
        if (isPrivateLanHost(h)) return true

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
        ioExecutor.execute {
            var conn: HttpURLConnection? = null
            try {
                val macBase = findRememberedMac()
                if (macBase.isEmpty()) throw IllegalStateException("请先连接已配对的 Mac")
                conn = (URL("$macBase/__lan_upload").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"; instanceFollowRedirects = false; doOutput = true
                    connectTimeout = 8000; readTimeout = 20000
                    setRequestProperty("Cookie", "jackyun_lan_session=${pairedSessionCookie(macBase)}")
                    setRequestProperty("X-File-Name", URLEncoder.encode(fileName, "UTF-8").replace("+", "%20"))
                    setRequestProperty("Content-Type", mimeType.ifBlank { "application/octet-stream" })
                }
                conn.outputStream.use { it.write(bytes) }
                if (conn.responseCode !in 200..299) throw IllegalStateException("发送失败（HTTP ${conn.responseCode}）")
                runOnUiThread {
                    performHaptic("success")
                    Toast.makeText(this, "已发送到 Mac：$fileName", Toast.LENGTH_LONG).show()
                }
            } catch (e: Exception) {
                runOnUiThread { Toast.makeText(this, "无法发送到 Mac：${e.message}", Toast.LENGTH_LONG).show() }
            } finally { conn?.disconnect() }
        }
    }

    private fun pushTextToMacLan(text: String) {
        ioExecutor.execute {
            var conn: HttpURLConnection? = null
            try {
                val macBase = findRememberedMac()
                if (macBase.isEmpty()) throw IllegalStateException("请先连接已配对的 Mac")
                val payload = JSONObject().put("kind", "text").put("content", text).toString().toByteArray(Charsets.UTF_8)
                conn = (URL("$macBase/__lan_relay").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"; instanceFollowRedirects = false; doOutput = true
                    connectTimeout = 8000; readTimeout = 15000
                    setRequestProperty("Cookie", "jackyun_lan_session=${pairedSessionCookie(macBase)}")
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                }
                conn.outputStream.use { it.write(payload) }
                if (conn.responseCode !in 200..299) throw IllegalStateException("发送失败（HTTP ${conn.responseCode}）")
                runOnUiThread {
                    performHaptic("success")
                    Toast.makeText(this, "已发送文本到 Mac", Toast.LENGTH_SHORT).show()
                }
            } catch (e: Exception) {
                runOnUiThread { Toast.makeText(this, "无法发送到 Mac：${e.message}", Toast.LENGTH_LONG).show() }
            } finally { conn?.disconnect() }
        }
    }

    private fun showMacInboxDialog() {
        ioExecutor.execute {
            try {
                val macBase = findRememberedMac()
                if (macBase.isEmpty()) throw IllegalStateException("请先连接已配对的 Mac")
                fun getItems(path: String, key: String): JSONArray {
                    val conn = (URL(macBase + path).openConnection() as HttpURLConnection).apply {
                        requestMethod = "GET"; instanceFollowRedirects = false
                        connectTimeout = 6000; readTimeout = 10000
                        setRequestProperty("Cookie", "jackyun_lan_session=${pairedSessionCookie(macBase)}")
                    }
                    return try {
                        if (conn.responseCode !in 200..299) throw IllegalStateException("获取失败（HTTP ${conn.responseCode}）")
                        JSONObject(conn.inputStream.bufferedReader().use { it.readText() }).optJSONArray(key) ?: JSONArray()
                    } finally { conn.disconnect() }
                }
                val textItems = getItems("/__lan_relay", "items")
                val fileItems = getItems("/__lan_uploads", "files")
                val items = mutableListOf<JSONObject>()
                val labels = mutableListOf<String>()
                for (i in 0 until textItems.length()) {
                    val obj = textItems.optJSONObject(i) ?: continue
                    items.add(obj)
                    labels.add("文字 · " + obj.optString("content").take(42))
                }
                for (i in 0 until fileItems.length()) {
                    val obj = fileItems.optJSONObject(i) ?: continue
                    items.add(obj.put("kind", "file"))
                    labels.add("文件 · " + obj.optString("name"))
                }
                runOnUiThread {
                    if (items.isEmpty()) {
                        Toast.makeText(this, "LAN 接力收件箱暂无记录", Toast.LENGTH_SHORT).show()
                        return@runOnUiThread
                    }
                    AlertDialog.Builder(this)
                        .setTitle("LAN 接力收件箱")
                        .setItems(labels.toTypedArray()) { _, which ->
                            val selected = items[which]
                            if (selected.optString("kind") == "file") {
                                val id = URLEncoder.encode(selected.optString("id"), "UTF-8")
                                enqueueDownload("$macBase/__lan_uploads/$id", selected.optString("name", "mac-file"), "application/octet-stream")
                            } else {
                                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                                cm.setPrimaryClip(ClipData.newPlainText("JackYun Mac", selected.optString("content")))
                                performHaptic("success")
                                Toast.makeText(this, "已复制到剪贴板", Toast.LENGTH_SHORT).show()
                            }
                        }
                        .setNegativeButton("关闭", null)
                        .show()
                }
            } catch (e: Exception) {
                runOnUiThread { Toast.makeText(this, "连接 Mac 失败：${e.message}", Toast.LENGTH_LONG).show() }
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

    private fun authenticateAndConnectMacLan(
        rawUrl: String,
        rawPin: String,
        onResult: (Boolean, String, String) -> Unit
    ) {
        val baseUrl = normalizeLanHostBaseUrl(rawUrl)
        val pin = rawPin.trim()
        if (baseUrl.isEmpty()) {
            onResult(false, "请输入有效的 Mac 局域网 IP（例如 192.168.1.10 或 172.20.10.2）", "")
            return
        }
        ioExecutor.execute {
            val ping = probeLanPing(baseUrl, 2500)
            if (ping == null) {
                onResult(false, "无法连接 $baseUrl，请确认 Mac 已开启「局域网本地服务器」且在同一 Wi-Fi / 热点下", baseUrl)
                return@execute
            }
            if (pin.isEmpty()) {
                val saved = normalizeLanHostBaseUrl(prefs.getString(KEY_MAC_LAN_URL, "").orEmpty())
                if (!resumePairedHost(saved, baseUrl)) {
                    onResult(false, "无法验证已配对 Mac，请在 Mac 上查看新的 6 位配对码", baseUrl)
                    return@execute
                }
            }
            if (pin.isNotEmpty()) {
                if (!Regex("^\\d{6}$").matches(pin)) {
                    onResult(false, "配对码应为 6 位数字（可在 Mac 局域网弹窗查看）", baseUrl)
                    return@execute
                }
                var conn: HttpURLConnection? = null
                try {
                    val payload = JSONObject().put("pin", pin).toString().toByteArray(Charsets.UTF_8)
                    conn = (URL("$baseUrl/__lan_login").openConnection() as HttpURLConnection).apply {
                        requestMethod = "POST"
                        instanceFollowRedirects = false
                        doOutput = true
                        connectTimeout = 4000
                        readTimeout = 4000
                        setRequestProperty("Content-Type", "application/json; charset=utf-8")
                        setRequestProperty("User-Agent", "JackYunAndroid/${BuildConfig.VERSION_NAME}")
                    }
                    conn.outputStream.use { it.write(payload) }
                    val code = conn.responseCode
                    if (code !in 200..299) {
                        val errBody = try {
                            conn.errorStream?.bufferedReader()?.use { it.readText() }.orEmpty()
                        } catch (_: Exception) { "" }
                        val errMsg = try {
                            JSONObject(errBody).optString("error", "")
                        } catch (_: Exception) { "" }
                        onResult(
                            false,
                            errMsg.ifBlank { "配对码错误（HTTP $code），请核对 Mac「局域网本地服务器」里的 6 位配对码" },
                            baseUrl
                        )
                        return@execute
                    }
                    val cookieMgr = CookieManager.getInstance()
                    cookieMgr.setAcceptCookie(true)
                    val setCookies = conn.headerFields.entries.firstOrNull { it.key?.equals("Set-Cookie", ignoreCase = true) == true }?.value ?: emptyList()
                    for (rawCookie in setCookies) {
                        cookieMgr.setCookie(baseUrl, rawCookie)
                    }
                    cookieMgr.flush()
                } catch (e: Exception) {
                    onResult(false, "配对登录请求失败：${e.message}", baseUrl)
                    return@execute
                } finally {
                    try { conn?.disconnect() } catch (_: Exception) {}
                }
            }
            val landingUrl = adaptLandingUrl("$baseUrl/m")
            val syncSummary = syncOfflinePackWithMac(baseUrl)
            if (!syncSummary.optBoolean("ok") && !syncSummary.optBoolean("cacheUpdated")) {
                onResult(false, syncSummary.optString("error", "同步失败，请重试"), baseUrl)
                return@execute
            }
            val editor = prefs.edit()
            editor.putString(KEY_MAC_LAN_URL, baseUrl)
            editor.remove(KEY_MAC_LAN_PIN)
            editor.putBoolean(KEY_MAC_RESUME_PROOF, ping.optInt("resumeProofVersion") == 1)
            editor.putString(KEY_SERVER_URL, landingUrl)
            editor.apply()
            syncPendingScansToMac(baseUrl)
            scheduleDropPoll(500L)
            if (!syncSummary.optBoolean("ok")) {
                onResult(false, syncSummary.optString("error", "已配对，但离线回传失败"), baseUrl)
                return@execute
            }
            val syncNote = if (syncSummary.optBoolean("ok", false)) {
                " · 已缓存 ${syncSummary.optInt("cueCount", 0)} 张 CUE / ${syncSummary.optInt("taskCount", 0)} 项待办" +
                    (if (syncSummary.optInt("pending") > 0) " · ${syncSummary.optInt("pending")} 条仍待同步" else "") +
                    (if (syncSummary.optInt("conflicts") > 0) " · ${syncSummary.optInt("conflicts")} 项冲突已处理，请查看同步记录" else "")
            } else ""
            onResult(true, "已连接 Mac 本地服务器$syncNote", landingUrl)
        }
    }

    private fun readOfflineFile(name: String, strict: Boolean = false): String = synchronized(offlineFilesLock) {
        val base = File(filesDir, name)
        val file = android.util.AtomicFile(base)
        try {
            val raw = file.readFully().toString(Charsets.UTF_8)
            if (strict && raw.isBlank()) throw IllegalStateException("空的离线持久文件")
            raw
        } catch (e: Exception) {
            if (strict && (base.exists() || File(filesDir, "$name.bak").exists() || File(filesDir, "$name.new").exists())) throw e
            ""
        }
    }

    private fun parseOfflineQueue(raw: String): JSONObject {
        val value = if (raw.isBlank()) JSONObject() else JSONObject(raw)
        for (key in value.keys()) {
            if (key !in offlineOperationKeys) throw IllegalArgumentException("未知离线队列字段")
            val rows = value.optJSONArray(key) ?: throw IllegalArgumentException("离线记录格式无效")
            for (i in 0 until rows.length()) {
                if (rows.optJSONObject(i) == null) throw IllegalArgumentException("离线记录格式无效")
            }
        }
        return value
    }

    private fun writeOfflineFile(name: String, json: String): Boolean = synchronized(offlineFilesLock) {
        val file = android.util.AtomicFile(File(filesDir, name))
        try {
            if (name == "offline_outbox.json") parseOfflineQueue(json) else JSONObject(json)
            val stream = file.startWrite()
            try {
                stream.write(json.toByteArray(Charsets.UTF_8))
                file.finishWrite(stream)
                true
            } catch (e: Exception) { file.failWrite(stream); false }
        } catch (_: Exception) { false }
    }

    private fun syncOfflinePackWithMac(baseUrl: String): JSONObject {
        syncActivityCount.incrementAndGet()
        setConnectionState("syncing", "pack-sync")
        val result = try { syncOfflinePackInternal(baseUrl) }
        catch (_: Exception) { JSONObject().put("ok", false).put("error", "同步失败，离线记录已保留") }
        finally { syncActivityCount.decrementAndGet() }
        setConnectionState(if (result.optBoolean("ok")) "connected" else "sync-error",
            if (result.optBoolean("ok")) "pack-complete" else "pack-failed")
        return result
    }

    private fun syncOfflinePackInternal(baseUrl: String): JSONObject = synchronized(offlineSyncLock) {
        val result = JSONObject()
        val cleanBase = normalizeLanHostBaseUrl(baseUrl)
        if (cleanBase.isEmpty()) return@synchronized result.put("ok", false).put("error", "未配置 Mac 地址")
        val cookie = CookieManager.getInstance().getCookie(cleanBase).orEmpty()
        val keys = offlineOperationKeys
        fun queue(raw: String): JSONObject = parseOfflineQueue(raw)
        fun count(obj: JSONObject): Int = keys.sumOf { obj.optJSONArray(it)?.length() ?: 0 }
        val sent = try { queue(readOfflineFile("offline_outbox.json", strict = true)) } catch (_: Exception) {
            return@synchronized result.put("ok", false).put("error", "离线队列无法读取，已保留文件")
        }
        val owner = prefs.getString("offline_pack_owner", "").orEmpty().ifBlank {
            normalizeLanHostBaseUrl(prefs.getString(KEY_MAC_LAN_URL, "").orEmpty())
        }
        fun pullPack(): String {
            var c: HttpURLConnection? = null
            try {
                c = (URL("$cleanBase/__desktop/v1/offline-pack").openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"; instanceFollowRedirects = false
                    connectTimeout = 5000; readTimeout = 10000
                    if (cookie.isNotEmpty()) setRequestProperty("Cookie", cookie)
                }
                if (c.responseCode !in 200..299) throw IllegalStateException(
                    if (c.responseCode == 401 || c.responseCode == 403) "连接需要 Mac 配对码" else "Mac 返回 HTTP ${c.responseCode}")
                val raw = c.inputStream.bufferedReader().use { it.readText() }
                val pack = JSONObject(raw)
                if (!pack.optBoolean("ok") || pack.optJSONArray("cues") == null || pack.optJSONArray("tasks") == null)
                    throw IllegalStateException("Mac 返回了无效离线数据")
                return raw
            } finally { c?.disconnect() }
        }
        val preflight = try { pullPack() } catch (e: Exception) {
            return@synchronized result.put("ok", false).put("error", e.message ?: "连接失败")
        }
        val hostId = JSONObject(preflight).optString("hostId")
        val cachedHostId = prefs.getString("offline_pack_host_id", "").orEmpty().ifBlank {
            try { JSONObject(readOfflineFile("offline_pack.json")).optString("hostId") } catch (_: Exception) { "" }
        }
        if (count(sent) > 0 && (
                (cachedHostId.isNotEmpty() && hostId != cachedHostId) ||
                (cachedHostId.isEmpty() && owner.isNotEmpty() && owner != cleanBase)
            )) {
            return@synchronized result.put("ok", false).put("error", "待回传记录属于原 Mac，请先连接原主机")
        }
        var pushedReviews = 0
        var pushedTasks = 0
        var pushedNewTasks = 0
        var conflicts = 0
        var conflictDetails = JSONArray()
        var acknowledgement: JSONObject? = null
        var rejected = JSONArray()
        var pushError = ""
        if (count(sent) > 0) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL("$cleanBase/__desktop/v1/offline-pack/push").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"; doOutput = true; instanceFollowRedirects = false
                    connectTimeout = 5000; readTimeout = 10000
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    if (cookie.isNotEmpty()) setRequestProperty("Cookie", cookie)
                }
                val payload = JSONObject(sent.toString())
                if (hostId.isNotEmpty()) payload.put("hostId", hostId)
                conn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
                if (conn.responseCode !in 200..299) throw IllegalStateException("回传失败 HTTP ${conn.responseCode}")
                val response = JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
                if (!response.optBoolean("ok")) throw IllegalStateException("Mac 未确认回传成功")
                pushedReviews = response.optInt("appliedCues")
                pushedTasks = response.optInt("appliedTasks")
                pushedNewTasks = response.optInt("createdTasksCount")
                conflictDetails = response.optJSONArray("conflicts") ?: JSONArray()
                conflicts = conflictDetails.length()
                if (conflicts > 0) {
                    val history = try { JSONObject(readOfflineFile("offline_sync_conflicts.json")).optJSONArray("conflicts") } catch (_: Exception) { null }
                    val merged = JSONArray()
                    val seen = mutableSetOf<String>()
                    for (rows in listOf(conflictDetails, history ?: JSONArray())) {
                        for (i in 0 until rows.length()) {
                            val row = rows.optJSONObject(i) ?: continue
                            if (seen.add(row.toString()) && merged.length() < 100) merged.put(row)
                        }
                    }
                    writeOfflineFile("offline_sync_conflicts.json", JSONObject().put("conflicts", merged).put("recordedAt", System.currentTimeMillis()).toString())
                }
                rejected = response.optJSONArray("rejected") ?: JSONArray()
                acknowledgement = response
            } catch (e: Exception) { pushError = e.message ?: "回传失败" }
            finally { conn?.disconnect() }
        }
        try {
            val raw = if (count(sent) > 0) pullPack() else preflight
            val pack = JSONObject(raw)
            if (pack.optString("hostId") != hostId) throw IllegalStateException("Mac 主机在同步期间更换")
            if (!writeOfflineFile("offline_pack.json", raw)) throw IllegalStateException("缓存写入失败")
            // Never discard pending edits until a fresh Mac snapshot is durably cached.
            // If a pull fails, exact operation IDs can safely be retried on the next sync.
            acknowledgement?.let { confirmed ->
                val acknowledged = confirmed.optJSONObject("acknowledged")
                // Older hosts can only confirm a complete successful batch.
                val legacyAllApplied = acknowledged == null && confirmed.optInt("skipped") == 0 &&
                    keys.drop(3).all { (sent.optJSONArray(it)?.length() ?: 0) == 0 } &&
                    pushedReviews + pushedTasks + pushedNewTasks == count(sent)
                synchronized(offlineFilesLock) {
                    val current = queue(readOfflineFile("offline_outbox.json", strict = true))
                    for (key in keys) {
                        val ids = acknowledged?.optJSONArray(key)
                        val sentRows = sent.optJSONArray(key) ?: JSONArray()
                        val snapshot = (0 until sentRows.length()).mapNotNull { sentRows.optJSONObject(it) }
                            .associateBy { it.optString("opId") }
                        val accepted = if (legacyAllApplied) snapshot.keys else
                            (0 until (ids?.length() ?: 0)).map { ids!!.optString(it) }.toSet()
                        val keep = JSONArray()
                        val rows = current.optJSONArray(key) ?: JSONArray()
                        for (i in 0 until rows.length()) {
                            val row = rows.optJSONObject(i) ?: continue
                            val id = row.optString("opId")
                            if (id !in accepted || snapshot[id]?.toString() != row.toString()) keep.put(row)
                        }
                        current.put(key, keep)
                    }
                    if (!writeOfflineFile("offline_outbox.json", current.toString())) throw IllegalStateException("无法保存回传确认")
                }

            }
            prefs.edit().putString("offline_pack_owner", cleanBase).putString("offline_pack_host_id", hostId).apply()
            val pending = count(queue(readOfflineFile("offline_outbox.json", strict = true)))
            // Missing acknowledgements are not successful syncs, even when HTTP is 200.
            val issues = JSONArray()
            val codes = (0 until rejected.length()).mapNotNull { rejected.optJSONObject(it) }
                .associateBy { it.optString("kind") + ":" + it.optString("opId") }
            val remaining = queue(readOfflineFile("offline_outbox.json", strict = true))
            for (key in keys) {
                val rows = remaining.optJSONArray(key) ?: JSONArray()
                for (i in 0 until rows.length()) {
                    val op = rows.optJSONObject(i) ?: continue
                    val id = op.optString("opId")
                    val code = codes["$key:$id"]?.optString("code") ?: if (pushError.isNotBlank()) "transport-failed" else "not-acknowledged"
                    issues.put(JSONObject().put("kind", key).put("opId", id).put("code", code))
                }
            }
            writeOfflineFile("offline_sync_issues.json", JSONObject().put("issues", issues).toString())
            result.put("ok", pushError.isBlank() && pending == 0).put("cacheUpdated", true)
                .put("cueCount", pack.optJSONArray("cues")!!.length())
                .put("taskCount", pack.optJSONArray("tasks")!!.length())
                .put("pushedReviews", pushedReviews).put("pushedTasks", pushedTasks)
                .put("pushedNewTasks", pushedNewTasks).put("pending", pending)
                .put("conflicts", conflicts).put("conflictDetails", conflictDetails).put("pushError", pushError)
                .put("syncedAt", System.currentTimeMillis())
            if (pushError.isNotBlank()) result.put("error", "缓存已更新，但回传失败，已保留 $pending 条待回传记录")
            else if (pending > 0) result.put("error", "缓存已更新，但 Mac 未确认 $pending 条记录，请查看待同步记录")
            result
        } catch (e: Exception) { result.put("ok", false).put("error", e.message ?: "同步失败") }
    }

    private fun getOfflineCacheSummary(): String {
        return try {
            val f = File(filesDir, "offline_pack.json")
            if (!f.exists()) return "尚未缓存 Mac 离线数据包（连上 Mac 后自动缓存）"
            val obj = JSONObject(f.readText(Charsets.UTF_8))
            val cues = obj.optJSONArray("cues")?.length() ?: 0
            val tasks = obj.optJSONArray("tasks")?.length() ?: 0
            val outboxF = File(filesDir, "offline_outbox.json")
            var pending = 0
            if (outboxF.exists()) {
                val ob = JSONObject(outboxF.readText(Charsets.UTF_8))
                pending = offlineOperationKeys.sumOf { ob.optJSONArray(it)?.length() ?: 0 }
            }
            "本地离线库：$cues 张错题 · $tasks 项待办" + if (pending > 0) " · $pending 条待回传" else " · 已同步"
        } catch (_: Exception) {
            "本地离线工作台就绪"
        }
    }

    private fun showMacConnectHubDialog() {
        runOnUiThread {
            try { activeHubDialog?.dismiss() } catch (_: Exception) {}
            activeHubDialog = null

            val bgCard = GradientDrawable().apply {
                setColor(Color.parseColor("#11131A"))
                cornerRadius = dpToPx(20).toFloat()
            }
            val scroll = ScrollView(this).apply {
                background = bgCard
            }
            val container = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dpToPx(20), dpToPx(18), dpToPx(20), dpToPx(16))
            }

            fun makeLabel(text: String): TextView = TextView(this).apply {
                this.text = text
                setTextColor(Color.parseColor("#A1A8BD"))
                textSize = 12f
                setPadding(0, dpToPx(12), 0, dpToPx(5))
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

            fun makeActionButton(label: String, primary: Boolean = false, onClick: () -> Unit): Button = Button(this).apply {
                text = label
                isAllCaps = false
                setTextColor(Color.parseColor(if (primary) "#09090D" else "#F5F5F7"))
                textSize = 13.5f
                typeface = Typeface.create(Typeface.SANS_SERIF, if (primary) Typeface.BOLD else Typeface.NORMAL)
                background = GradientDrawable().apply {
                    setColor(Color.parseColor(if (primary) "#7C8BFF" else "#1C2030"))
                    cornerRadius = dpToPx(12).toFloat()
                    setStroke(dpToPx(1), Color.parseColor(if (primary) "#99A6FF" else "#2F364B"))
                }
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dpToPx(8) }
                setOnClickListener { onClick() }
            }

            val header = TextView(this).apply {
                text = "Mac 互联与离线学习中心"
                setTextColor(Color.parseColor("#F5F5F7"))
                textSize = 18f
                typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            }
            val sub = TextView(this).apply {
                text = "${getOfflineCacheSummary()} · v${BuildConfig.VERSION_NAME}"
                setTextColor(Color.parseColor("#8B95B0"))
                textSize = 12f
                setPadding(0, dpToPx(4), 0, dpToPx(4))
            }

            val discoveredSnapshot: List<DiscoveredMac> = synchronized(discoveredLanHosts) {
                discoveredLanHosts.values.sortedBy { it.latencyMs }
            }

            container.addView(header)
            container.addView(sub)

            val savedMacBase = normalizeLanHostBaseUrl(prefs.getString(KEY_MAC_LAN_URL, "").orEmpty())
                .ifBlank { discoveredSnapshot.firstOrNull()?.url.orEmpty() }
            val macUrlInput = makeInput(
                savedMacBase,
                "例如 192.168.1.10 或 172.20.10.2（自动补 :45820）",
                InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            )
            val macPinInput = makeInput(
                "",
                "Mac「局域网本地服务器」6 位配对码",
                InputType.TYPE_CLASS_NUMBER
            )

            if (discoveredSnapshot.isNotEmpty()) {
                container.addView(makeLabel("已验证在线的 Mac 本地服务器（点击直接连接）"))
                for (mac in discoveredSnapshot) {
                    val serviceName = mac.name
                    val hostUrl = mac.url
                    container.addView(
                        makeActionButton("⚡ 直连 $serviceName (${mac.ip} · ${mac.latencyMs}ms)") {
                            macUrlInput.setText(hostUrl)
                            val pinNow = macPinInput.text.toString().trim()
                            Toast.makeText(this, "正在连接 $serviceName…", Toast.LENGTH_SHORT).show()
                            authenticateAndConnectMacLan(hostUrl, pinNow) { ok, msg, targetUrl ->
                                runOnUiThread {
                                    Toast.makeText(this, msg, if (ok) Toast.LENGTH_SHORT else Toast.LENGTH_LONG).show()
                                    if (ok) {
                                        performHaptic("success")
                                        activeHubDialog?.dismiss()
                                        activeHubDialog = null
                                        openWebLocation(targetUrl)
                                    }
                                }
                            }
                        }
                    )
                }
            }

            container.addView(makeLabel("Mac 局域网 / 热点地址（统一端口 45820）"))
            container.addView(macUrlInput)
            container.addView(makeLabel("6 位配对码（Mac 点击底部 LAN 胶囊查看）"))
            container.addView(makeLabel("HTTP 局域网未加密，仅在可信 Wi-Fi / 热点使用。若 Mac 已启用 HTTPS，请输入 https:// 地址；验证失败不会降级。"))
            container.addView(macPinInput)

            container.addView(makeActionButton("🚀 验证配对码并直连 Mac（同时缓存离线包）", primary = true) {
                val inputUrl = macUrlInput.text.toString().trim()
                val inputPin = macPinInput.text.toString().trim()
                Toast.makeText(this, "正在校验连通性与配对码…", Toast.LENGTH_SHORT).show()
                authenticateAndConnectMacLan(inputUrl, inputPin) { ok, msg, targetUrl ->
                    runOnUiThread {
                        Toast.makeText(this, msg, if (ok) Toast.LENGTH_SHORT else Toast.LENGTH_LONG).show()
                        if (ok) {
                            performHaptic("success")
                            activeHubDialog?.dismiss()
                            activeHubDialog = null
                            openWebLocation(targetUrl)
                        } else {
                            performHaptic("error")
                        }
                    }
                }
            })

            container.addView(makeActionButton("🔄 仅与 Mac 双向同步离线数据（推进度 + 拉新题）") {
                val inputUrl = macUrlInput.text.toString().trim()
                val inputPin = macPinInput.text.toString().trim()
                Toast.makeText(this, "正在与 Mac 双向同步…", Toast.LENGTH_SHORT).show()
                authenticateAndConnectMacLan(inputUrl, inputPin) { ok, msg, _ ->
                    runOnUiThread {
                        Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
                        if (ok) {
                            performHaptic("success")
                            activeHubDialog?.dismiss()
                            activeHubDialog = null
                            if (webView.url?.startsWith(offlineFallbackUrl) == true) {
                                webView.reload()
                            }
                        }
                    }
                }
            })

            container.addView(makeActionButton("📚 进入本地离线学习工作台（无电脑也能学）") {
                activeHubDialog?.dismiss()
                activeHubDialog = null
                loadPortalUrl(offlineFallbackUrl)
            })

            container.addView(makeActionButton("🔍 重新扫描局域网与个人热点 Mac") {
                Toast.makeText(this, "正在探测 Wi-Fi / 热点中的 Mac…", Toast.LENGTH_SHORT).show()
                probeHotspotLanHosts {
                    val found = synchronized(discoveredLanHosts) { discoveredLanHosts.values.minByOrNull { it.latencyMs } }
                    if (found != null) {
                        macUrlInput.setText(found.url)
                        Toast.makeText(this, "已找到可用 Mac：${found.name} (${found.ip} · ${found.latencyMs}ms)", Toast.LENGTH_SHORT).show()
                    } else {
                        Toast.makeText(this, "未自动发现 Mac，请直接输入 Mac 显示的 IP", Toast.LENGTH_LONG).show()
                    }
                }
            })

            container.addView(makeLabel("连接诊断 · 不包含网络地址、凭证或学习内容"))
            container.addView(makeLabel("当前状态：$connectionState · 重试 $connectionAttempts 次"))
            container.addView(makeActionButton("重新检测已配对 Mac") {
                scheduleConnectionCheck(0)
                Toast.makeText(this@MainActivity, "正在后台检查连接", Toast.LENGTH_SHORT).show()
            })
            container.addView(makeActionButton("分享连接诊断") { shareConnectionDiagnostics() })
            container.addView(Switch(this).apply {
                text = "兼容渲染模式（模拟器黑屏时开启）"
                setTextColor(Color.parseColor("#F5F5F7"))
                isChecked = useCompatibilityRendering
                setOnCheckedChangeListener { _, enabled ->
                    useCompatibilityRendering = enabled
                    webView.setLayerType(if (enabled) View.LAYER_TYPE_SOFTWARE else View.LAYER_TYPE_NONE, null)
                }
            })
            val autoRoute = Switch(this).apply {
                text = "启动时优先离线缓存 / Mac / 在线云端"
                setTextColor(Color.parseColor("#F5F5F7"))
                isChecked = prefs.getBoolean(KEY_AUTO_ROUTE, false)
                setOnCheckedChangeListener { _, checked -> prefs.edit().putBoolean(KEY_AUTO_ROUTE, checked).apply() }
            }
            container.addView(autoRoute)
            container.addView(makeActionButton("自动选择学习工作台") {
                activeHubDialog?.dismiss()
                activeHubDialog = null
                openPreferredWorkspace()
            })
            container.addView(makeActionButton("☁️ 切回官方云端 (jackyun.top)") {
                prefs.edit().remove(KEY_SERVER_URL).putBoolean(KEY_AUTO_ROUTE, false).apply()
                activeHubDialog?.dismiss()
                activeHubDialog = null
                loadPortalUrl(defaultPortalUrl)
            })

            val keepAwakeRow = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(0, dpToPx(12), 0, dpToPx(4))
            }
            val keepAwakeLabel = TextView(this).apply {
                text = "专注防息屏（保持屏幕常亮）"
                setTextColor(Color.parseColor("#E4E6EE"))
                textSize = 13f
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
            container.addView(keepAwakeRow)

            container.addView(makeActionButton("🔄 检查 GitHub 最新 APK 更新") {
                activeHubDialog?.dismiss()
                activeHubDialog = null
                checkForUpdatesFromGitHub()
            })

            scroll.addView(container)

            val dlg = AlertDialog.Builder(this)
                .setView(scroll)
                .setNegativeButton("关闭") { d, _ ->
                    d.dismiss()
                    if (activeHubDialog === d) activeHubDialog = null
                }
                .setOnDismissListener {
                    if (activeHubDialog === it) activeHubDialog = null
                }
                .create()
            activeHubDialog = dlg
            dlg.show()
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
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val focusChannel = NotificationChannel(
                CHANNEL_ID,
                "JackYun 专注与提醒",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "番茄专注、复习提醒与系统通知"
            }
            val dropChannel = NotificationChannel(
                DROP_CHANNEL_ID,
                "JackYun 隔空投送",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "收到来自 Mac 的文件、照片与剪贴板投送通知"
                enableVibration(true)
            }
            nm.createNotificationChannel(focusChannel)
            nm.createNotificationChannel(dropChannel)
        }
    }

    private fun connectByQrUrl(rawInput: String) {
        val raw = rawInput.trim()
        if (raw.isEmpty()) {
            notifyQrJoinResult(false, "二维码内容为空", "", "")
            return
        }
        ioExecutor.execute {
            try {
                var targetJoinUrl = ""
                var baseUrl = ""
                var pin = ""
                val uri = Uri.parse(raw)
                when {
                    uri.scheme == "jackyun" && uri.host == "join" -> {
                        val embedded = uri.getQueryParameter("url").orEmpty().trim()
                        if (embedded.isNotEmpty()) {
                            targetJoinUrl = embedded
                            baseUrl = normalizeLanHostBaseUrl(embedded)
                        } else {
                            val host = (uri.getQueryParameter("host") ?: uri.getQueryParameter("ip")).orEmpty().trim()
                            val port = uri.getQueryParameter("port")?.toIntOrNull() ?: 45820
                            val scheme = if (uri.getQueryParameter("scheme") == "https") "https" else "http"
                            val token = uri.getQueryParameter("token").orEmpty().trim()
                            pin = uri.getQueryParameter("pin").orEmpty().trim()
                            baseUrl = normalizeLanHostBaseUrl("$scheme://$host:$port")
                            if (baseUrl.isNotEmpty() && token.isNotEmpty()) {
                                targetJoinUrl = "$baseUrl/__lan_join?token=${URLEncoder.encode(token, "UTF-8")}"
                            }
                        }
                    }
                    isValidHttpUrl(raw) -> {
                        baseUrl = normalizeLanHostBaseUrl(raw)
                        if (uri.path == "/__lan_join" && !uri.getQueryParameter("token").isNullOrBlank()) {
                            targetJoinUrl = raw
                        } else {
                            pin = uri.getQueryParameter("pin").orEmpty().trim()
                        }
                    }
                }

                if (baseUrl.isEmpty()) {
                    notifyQrJoinResult(false, "未识别到有效的 JackYun Mac 局域网二维码", "", "")
                    return@execute
                }

                if (targetJoinUrl.isNotEmpty()) {
                    var conn: HttpURLConnection? = null
                    try {
                        conn = (URL(targetJoinUrl).openConnection() as HttpURLConnection).apply {
                            requestMethod = "GET"
                            instanceFollowRedirects = false
                            connectTimeout = 5000
                            readTimeout = 5000
                            useCaches = false
                            setRequestProperty("User-Agent", "JackYunAndroid/${BuildConfig.VERSION_NAME}")
                        }
                        val code = conn.responseCode
                        if (code !in listOf(200, 302, 303)) {
                            notifyQrJoinResult(false, "二维码已过期或无效（HTTP $code），请刷新 Mac 端二维码重试", baseUrl, "")
                            return@execute
                        }
                        val cookieMgr = CookieManager.getInstance()
                        cookieMgr.setAcceptCookie(true)
                        val setCookies = conn.headerFields.entries
                            .firstOrNull { it.key?.equals("Set-Cookie", ignoreCase = true) == true }?.value ?: emptyList()
                        for (c in setCookies) cookieMgr.setCookie(baseUrl, c)
                        cookieMgr.flush()
                    } finally {
                        conn?.disconnect()
                    }
                    val ping = probeLanPing(baseUrl, 1500)
                    val landingUrl = adaptLandingUrl("$baseUrl/m")
                    val syncSummary = syncOfflinePackWithMac(baseUrl)
                    prefs.edit()
                        .putString(KEY_MAC_LAN_URL, baseUrl)
                        .remove(KEY_MAC_LAN_PIN)
                        .putBoolean(KEY_MAC_RESUME_PROOF, ping?.optInt("resumeProofVersion") == 1)
                        .putString(KEY_SERVER_URL, landingUrl)
                        .apply()
                    syncPendingScansToMac(baseUrl)
                    scheduleDropPoll(500L)
                    val hostName = ping?.optString("hostName").orEmpty().ifBlank { Uri.parse(baseUrl).host ?: "Mac" }
                    val msg = if (syncSummary.optBoolean("ok")) "✅ 扫码直连 $hostName 成功并已同步离线数据"
                    else "✅ 已扫码连接 $hostName"
                    notifyQrJoinResult(true, msg, baseUrl, landingUrl)
                } else {
                    authenticateAndConnectMacLan(baseUrl, pin) { ok, msg, landingUrl ->
                        notifyQrJoinResult(ok, msg, baseUrl, landingUrl)
                    }
                }
            } catch (e: Exception) {
                notifyQrJoinResult(false, "扫码连接失败：${e.message ?: "请检查网络"}", "", "")
            }
        }
    }

    private fun notifyQrJoinResult(ok: Boolean, message: String, baseUrl: String, landingUrl: String) {
        val payload = JSONObject()
            .put("ok", ok)
            .put("message", message)
            .put("baseUrl", baseUrl)
            .put("landingUrl", landingUrl)
            .toString()
        runOnUiThread {
            performHaptic(if (ok) "success" else "error")
            Toast.makeText(this, message, Toast.LENGTH_LONG).show()
            if (!isDestroyed && ::webView.isInitialized && offlineWebViewMode) {
                webView.evaluateJavascript(
                    "window.__JACKYUN_QR_JOIN_DONE__ && window.__JACKYUN_QR_JOIN_DONE__(JSON.parse(${JSONObject.quote(payload)}));",
                    null
                )
            }
        }
    }

    private fun syncPendingScansToMac(macBase: String) {
        if (macBase.isEmpty() || !pendingScanSyncInFlight.compareAndSet(false, true)) return
        ioExecutor.execute {
            try {
                val queueFile = File(filesDir, "pending_mac_scans.json")
                if (!queueFile.exists()) return@execute
                val arr = JSONArray(queueFile.readText(Charsets.UTF_8))
                if (arr.length() == 0) return@execute
                val cookie = CookieManager.getInstance().getCookie(macBase).orEmpty()
                if (!cookie.contains("jackyun_lan_session=")) return@execute
                val scanDir = File(filesDir, "pending_scans")
                val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
                val remaining = JSONArray()
                var syncedCount = 0

                for (i in 0 until arr.length()) {
                    val item = arr.optJSONObject(i) ?: continue
                    val title = item.optString("title", "Android 离线扫描")
                    val files = item.optJSONArray("files") ?: JSONArray()
                    val pagesJson = JSONArray()
                    val rawPages = mutableListOf<File>()
                    for (j in 0 until files.length()) {
                        val f = File(scanDir, files.optString(j))
                        if (f.isFile) {
                            rawPages.add(f)
                            val b64 = Base64.encodeToString(f.readBytes(), Base64.NO_WRAP)
                            pagesJson.put(JSONObject().put("dataUrl", "data:image/jpeg;base64,$b64"))
                        }
                    }
                    if (rawPages.isEmpty()) continue
                    var ok = false
                    var code = 0
                    var conn: HttpURLConnection? = null
                    try {
                        val body = JSONObject().put("title", title).put("pages", pagesJson).put("deviceName", deviceName)
                            .toString().toByteArray(Charsets.UTF_8)
                        conn = (URL("$macBase/__lan/scan/upload").openConnection() as HttpURLConnection).apply {
                            requestMethod = "POST"; instanceFollowRedirects = false; doOutput = true
                            connectTimeout = 6000; readTimeout = 25000
                            setRequestProperty("Cookie", cookie)
                            setRequestProperty("Content-Type", "application/json; charset=utf-8")
                        }
                        conn.outputStream.use { it.write(body) }
                        code = conn.responseCode
                        ok = code in 200..299
                    } finally { conn?.disconnect() }

                    if (!ok && code == 404) {
                        var fbOk = true
                        rawPages.forEachIndexed { idx, f ->
                            var fc: HttpURLConnection? = null
                            try {
                                fc = (URL("$macBase/__lan_upload").openConnection() as HttpURLConnection).apply {
                                    requestMethod = "POST"; instanceFollowRedirects = false; doOutput = true
                                    connectTimeout = 6000; readTimeout = 20000
                                    setRequestProperty("Cookie", cookie)
                                    setRequestProperty("X-File-Name", URLEncoder.encode("Scan-Offline-${idx + 1}-${f.name}", "UTF-8").replace("+", "%20"))
                                    setRequestProperty("Content-Type", "image/jpeg")
                                }
                                fc.outputStream.use { it.write(f.readBytes()) }
                                if (fc.responseCode !in 200..299) fbOk = false
                            } finally { fc?.disconnect() }
                        }
                        ok = fbOk
                    }

                    if (ok) {
                        syncedCount++
                        rawPages.forEach { it.delete() }
                    } else {
                        remaining.put(item)
                    }
                }
                queueFile.writeText(remaining.toString(), Charsets.UTF_8)
                if (syncedCount > 0) {
                    runOnUiThread {
                        performHaptic("success")
                        Toast.makeText(this, "✅ 已自动将 $syncedCount 份离线扫描同步到 Mac", Toast.LENGTH_LONG).show()
                    }
                }
            } catch (_: Exception) {
            } finally {
                pendingScanSyncInFlight.set(false)
            }
        }
    }

    private fun scheduleDropPoll(delayMs: Long) {
        connectionHandler.post {
            if (!foregroundActive || isDestroyed) return@post
            connectionHandler.removeCallbacks(dropPollTick)
            connectionHandler.postDelayed(dropPollTick, delayMs)
        }
    }

    private fun pollMacDropInbox() {
        if (!foregroundActive || isDestroyed || !dropPollInFlight.compareAndSet(false, true)) return
        val macBase = normalizeLanHostBaseUrl(prefs.getString(KEY_MAC_LAN_URL, "").orEmpty())
        val cookie = if (macBase.isNotEmpty()) pairedSessionCookie(macBase) else ""
        if (macBase.isEmpty() || cookie.isEmpty()) {
            dropPollInFlight.set(false)
            scheduleDropPoll(5000L)
            return
        }
        ioExecutor.execute {
            try {
                val newItems = mutableListOf<JSONObject>()
                var conn: HttpURLConnection? = null
                var status = 0
                try {
                    conn = (URL("$macBase/__lan/drop/inbox").openConnection() as HttpURLConnection).apply {
                        requestMethod = "GET"; instanceFollowRedirects = false
                        connectTimeout = 3000; readTimeout = 4000; useCaches = false
                        setRequestProperty("Cookie", "jackyun_lan_session=$cookie")
                    }
                    status = conn.responseCode
                    if (status in 200..299) {
                        val json = JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
                        val arr = json.optJSONArray("items") ?: JSONArray()
                        for (i in 0 until arr.length()) {
                            val obj = arr.optJSONObject(i) ?: continue
                            val id = obj.optString("id")
                            if (id.isBlank()) continue
                            if (seenDropIds.add(id)) {
                                if (obj.optString("kind") == "file" && obj.optString("downloadUrl").isBlank()) {
                                    obj.put("downloadUrl", "$macBase/__lan/drop/file/${URLEncoder.encode(id, "UTF-8")}")
                                }
                                newItems.add(obj)
                            }
                        }
                    }
                } finally { conn?.disconnect() }

                // Fallback for older Mac servers: check /__lan_relay for Mac-originated text items
                if (status == 404) {
                    var rc: HttpURLConnection? = null
                    try {
                        rc = (URL("$macBase/__lan_relay").openConnection() as HttpURLConnection).apply {
                            requestMethod = "GET"; instanceFollowRedirects = false
                            connectTimeout = 3000; readTimeout = 4000; useCaches = false
                            setRequestProperty("Cookie", "jackyun_lan_session=$cookie")
                        }
                        if (rc.responseCode in 200..299) {
                            val json = JSONObject(rc.inputStream.bufferedReader().use { it.readText() })
                            val arr = json.optJSONArray("items") ?: JSONArray()
                            for (i in 0 until arr.length()) {
                                val obj = arr.optJSONObject(i) ?: continue
                                val id = obj.optString("id")
                                if (id.isBlank()) continue
                                val device = obj.optString("device").lowercase()
                                if ((device.contains("mac") || device.contains("desktop")) && seenDropIds.add(id)) {
                                    newItems.add(JSONObject().apply {
                                        put("id", id)
                                        put("kind", "text")
                                        put("name", "来自 Mac 的文本")
                                        put("content", obj.optString("content"))
                                        put("fromDevice", obj.optString("device", "Mac"))
                                        put("ts", obj.optLong("ts", System.currentTimeMillis()))
                                    })
                                }
                            }
                        }
                    } finally { rc?.disconnect() }
                }

                for (item in newItems) {
                    synchronized(recentDropItems) {
                        recentDropItems.addFirst(item)
                        while (recentDropItems.size > 20) recentDropItems.removeLast()
                    }
                    showMacDropNotification(item)
                    val jsonStr = item.toString()
                    runOnUiThread {
                        if (!isDestroyed && ::webView.isInitialized && offlineWebViewMode) {
                            webView.evaluateJavascript(
                                "window.__onMacDropItem && window.__onMacDropItem(JSON.parse(${JSONObject.quote(jsonStr)}));",
                                null
                            )
                        }
                    }
                }
            } catch (_: Exception) {
            } finally {
                dropPollInFlight.set(false)
                if (foregroundActive && !isDestroyed) scheduleDropPoll(5000L)
            }
        }
    }

    private fun showMacDropNotification(item: JSONObject) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        val kind = item.optString("kind", "file")
        val name = item.optString("name", if (kind == "text") "剪贴板文本" else "新文件")
        val preview = if (kind == "text") item.optString("content").take(60) else name
        val title = if (kind == "text") "💻 收到来自 Mac 的文本" else "💻 收到来自 Mac 的文件"
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else PendingIntent.FLAG_UPDATE_CURRENT
        val pendingIntent = PendingIntent.getActivity(this, (System.currentTimeMillis() % 10000).toInt(), openIntent, piFlags)
        val notification = NotificationCompat.Builder(this, DROP_CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(preview)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setContentIntent(pendingIntent)
            .setAutoCancel(true)
            .build()
        try {
            NotificationManagerCompat.from(this).notify((item.optString("id").hashCode() and 0x7fffffff), notification)
        } catch (_: Exception) {}
    }

    private fun ackMacDropItemAsync(id: String) {
        if (id.isBlank()) return
        ioExecutor.execute {
            var conn: HttpURLConnection? = null
            try {
                val macBase = normalizeLanHostBaseUrl(prefs.getString(KEY_MAC_LAN_URL, "").orEmpty())
                val cookie = if (macBase.isNotEmpty()) pairedSessionCookie(macBase) else ""
                if (macBase.isEmpty() || cookie.isEmpty()) return@execute
                val body = JSONObject().put("id", id).toString().toByteArray(Charsets.UTF_8)
                conn = (URL("$macBase/__lan/drop/ack").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"; instanceFollowRedirects = false; doOutput = true
                    connectTimeout = 4000; readTimeout = 4000
                    setRequestProperty("Cookie", "jackyun_lan_session=$cookie")
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                }
                conn.outputStream.use { it.write(body) }
                val code = conn.responseCode
                if (code in 200..299) {
                    val hasPending = synchronized(pendingDropLock) {
                        readPendingDropDownloads().has(id)
                    }
                    if (hasPending) {
                        upsertPendingDropDownload(id) {
                            it.put("status", "acknowledged")
                            it.put("error", "")
                        }
                    }
                }
            } catch (_: Exception) {
            } finally { conn?.disconnect() }
        }
    }

    private fun emitDropUploadProgress(name: String, percent: Int, done: Boolean, ok: Boolean, error: String = "") {
        val payload = JSONObject()
            .put("name", name)
            .put("percent", percent)
            .put("done", done)
            .put("ok", ok)
            .put("error", error)
            .toString()
        runOnUiThread {
            if (!isDestroyed && ::webView.isInitialized && offlineWebViewMode) {
                webView.evaluateJavascript(
                    "window.__onDropUploadProgress && window.__onDropUploadProgress(JSON.parse(${JSONObject.quote(payload)}));",
                    null
                )
            }
        }
    }

    private fun uploadUriToMacDrop(uri: Uri) {
        val fileName = resolveDisplayName(uri)
        val mime = contentResolver.getType(uri).orEmpty().ifBlank { "application/octet-stream" }
        emitDropUploadProgress(fileName, 10, done = false, ok = true)
        ioExecutor.execute {
            try {
                val macBase = findRememberedMac()
                if (macBase.isEmpty()) throw IllegalStateException("请先连接已配对的 Mac")
                val cookie = pairedSessionCookie(macBase)
                val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() }
                    ?: throw IllegalStateException("无法读取所选文件")
                if (bytes.isEmpty()) throw IllegalStateException("文件内容为空")
                emitDropUploadProgress(fileName, 35, done = false, ok = true)

                fun postTo(path: String): Int {
                    var c: HttpURLConnection? = null
                    return try {
                        c = (URL("$macBase$path").openConnection() as HttpURLConnection).apply {
                            requestMethod = "POST"; instanceFollowRedirects = false; doOutput = true
                            connectTimeout = 8000; readTimeout = 30000
                            setRequestProperty("Cookie", "jackyun_lan_session=$cookie")
                            setRequestProperty("X-File-Name", URLEncoder.encode(fileName, "UTF-8").replace("+", "%20"))
                            setRequestProperty("Content-Type", mime)
                            setRequestProperty("X-Device-Name", URLEncoder.encode("${Build.MANUFACTURER} ${Build.MODEL}".trim(), "UTF-8").replace("+", "%20"))
                        }
                        c.outputStream.use { out ->
                            val chunkSize = 32768
                            var offset = 0
                            while (offset < bytes.size) {
                                val len = minOf(chunkSize, bytes.size - offset)
                                out.write(bytes, offset, len)
                                offset += len
                                val pct = 35 + ((offset.toLong() * 60L) / bytes.size.coerceAtLeast(1)).toInt()
                                emitDropUploadProgress(fileName, pct.coerceAtMost(95), done = false, ok = true)
                            }
                        }
                        c.responseCode
                    } finally { c?.disconnect() }
                }

                var code = postTo("/__lan/drop/upload")
                if (code == 404) code = postTo("/__lan_upload")
                if (code !in 200..299) throw IllegalStateException("Mac 返回 HTTP $code")
                emitDropUploadProgress(fileName, 100, done = true, ok = true)
                runOnUiThread {
                    performHaptic("success")
                    Toast.makeText(this, "✅ 已投送到 Mac：$fileName", Toast.LENGTH_LONG).show()
                }
            } catch (e: Exception) {
                val msg = e.message ?: "发送失败"
                emitDropUploadProgress(fileName, 0, done = true, ok = false, error = msg)
                runOnUiThread {
                    performHaptic("error")
                    Toast.makeText(this, "投送失败：$msg", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun dropClipboardTextToMac(rawText: String) {
        val text = rawText.trim().ifBlank {
            try {
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.primaryClip?.getItemAt(0)?.coerceToText(this)?.toString()?.trim().orEmpty()
            } catch (_: Exception) { "" }
        }
        if (text.isEmpty()) {
            runOnUiThread { Toast.makeText(this, "剪贴板为空，请先复制文本或直接输入", Toast.LENGTH_SHORT).show() }
            return
        }
        emitDropUploadProgress("剪贴板文本", 30, done = false, ok = true)
        ioExecutor.execute {
            try {
                val macBase = findRememberedMac()
                if (macBase.isEmpty()) throw IllegalStateException("请先连接已配对的 Mac")
                val cookie = pairedSessionCookie(macBase)
                val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
                val payload = JSONObject()
                    .put("kind", "text")
                    .put("content", text)
                    .put("deviceName", deviceName)
                    .toString().toByteArray(Charsets.UTF_8)

                fun postJson(path: String): Int {
                    var c: HttpURLConnection? = null
                    return try {
                        c = (URL("$macBase$path").openConnection() as HttpURLConnection).apply {
                            requestMethod = "POST"; instanceFollowRedirects = false; doOutput = true
                            connectTimeout = 6000; readTimeout = 10000
                            setRequestProperty("Cookie", "jackyun_lan_session=$cookie")
                            setRequestProperty("Content-Type", "application/json; charset=utf-8")
                        }
                        c.outputStream.use { it.write(payload) }
                        c.responseCode
                    } finally { c?.disconnect() }
                }

                var code = postJson("/__lan/drop/upload")
                if (code == 404) code = postJson("/__lan_relay")
                if (code !in 200..299) throw IllegalStateException("Mac 返回 HTTP $code")
                emitDropUploadProgress("剪贴板文本", 100, done = true, ok = true)
                runOnUiThread {
                    performHaptic("success")
                    Toast.makeText(this, "✅ 已投送剪贴板到 Mac", Toast.LENGTH_SHORT).show()
                }
            } catch (e: Exception) {
                val msg = e.message ?: "投送失败"
                emitDropUploadProgress("剪贴板文本", 0, done = true, ok = false, error = msg)
                runOnUiThread { Toast.makeText(this, "剪贴板投送失败：$msg", Toast.LENGTH_LONG).show() }
            }
        }
    }

    inner class JackYunBridge(private val offlineOnly: Boolean) {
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
        fun openDocumentStudio() {
            runOnUiThread { startActivity(Intent(this@MainActivity, DocumentStudioActivity::class.java)) }
        }

        @JavascriptInterface
        fun openOfflineWorkspace() {
            runOnUiThread { openWebLocation(offlineFallbackUrl) }
        }

        @JavascriptInterface
        fun loadOfflineSyncConflicts(): String = if (offlineOnly) readOfflineFile("offline_sync_conflicts.json") else ""

        @JavascriptInterface
        fun loadOfflineSyncIssues(): String = if (offlineOnly) readOfflineFile("offline_sync_issues.json") else ""

        @JavascriptInterface
        fun exportOfflineRecovery(): Boolean {
            if (!offlineOnly) return false
            return try {
                val raw = readOfflineFile("offline_outbox.json", strict = true)
                val queue = parseOfflineQueue(raw)
                val hostId = JSONObject(readOfflineFile("offline_pack.json", strict = true)).optString("hostId")
                if (hostId.isBlank()) return false
                val backup = JSONObject().put("format", "jackyun-offline-recovery-v1")
                    .put("hostId", hostId).put("exportedAt", System.currentTimeMillis()).put("outbox", queue)
                val encoded = backup.toString().toByteArray(Charsets.UTF_8)
                if (encoded.size > 4 * 1024 * 1024) return false
                val folder = File(cacheDir, "exports").apply { mkdirs() }
                val exported = File(folder, "jackyun-offline-recovery-${System.currentTimeMillis()}.json")
                exported.writeBytes(encoded)
                shareFileViaSheet(exported, "application/json")
                true
            } catch (_: Exception) { false }
        }

        @JavascriptInterface
        fun importOfflineRecovery() {
            if (offlineOnly) runOnUiThread {
                if (offlineWebViewMode && !isDestroyed) recoveryPicker.launch(arrayOf("application/json", "text/plain", "application/octet-stream"))
            }
        }

        @JavascriptInterface
        fun clearOfflineSyncConflicts(): Boolean = offlineOnly && writeOfflineFile("offline_sync_conflicts.json", "{\"conflicts\":[]}")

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
            prefs.edit().remove(KEY_SERVER_URL).putBoolean(KEY_AUTO_ROUTE, false).apply()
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
            ioExecutor.execute {
                val saved = findRememberedMac()
                if (saved.isNotEmpty()) {
                    authenticateAndConnectMacLan(saved, "") { ok, msg, target ->
                        runOnUiThread {
                            if (ok) openWebLocation(target)
                            else showMacConnectHubDialog()
                            Toast.makeText(this@MainActivity, msg, Toast.LENGTH_SHORT).show()
                        }
                    }
                } else {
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
        fun scheduleOfflineFocus(deadline: Long): Boolean = offlineOnly && OfflineFocusAlarm.schedule(this@MainActivity, deadline)

        @JavascriptInterface
        fun cancelOfflineFocus() { if (offlineOnly) OfflineFocusAlarm.cancel(this@MainActivity) }

        @JavascriptInterface
        fun completeOfflineFocus(deadline: Long) { if (offlineOnly) OfflineFocusAlarm.complete(this@MainActivity, deadline) }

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
        fun saveOfflinePack(json: String): Boolean = offlineOnly && writeOfflineFile("offline_pack.json", json)

        @JavascriptInterface
        fun loadOfflinePack(): String = if (offlineOnly) readOfflineFile("offline_pack.json") else ""

        @JavascriptInterface
        fun saveOfflineOutbox(json: String): Boolean = synchronized(offlineFilesLock) {
            // The UI guard is not sufficient if a background sync starts between editing and saving.
            offlineOnly && syncActivityCount.get() == 0 && !rememberedSyncInFlight.get() &&
                writeOfflineFile("offline_outbox.json", json)
        }

        @JavascriptInterface
        fun loadOfflineOutbox(): String {
            if (!offlineOnly) return ""
            return try {
                val raw = readOfflineFile("offline_outbox.json", strict = true)
                parseOfflineQueue(raw)
                raw
            } catch (_: Exception) { JSONObject().put("readError", true).toString() }
        }

        @JavascriptInterface
        fun getConnectionDiagnostics(): String = if (offlineOnly) connectionDiagnostics() else ""

        @JavascriptInterface
        fun requestConnectionRetry() { if (offlineOnly) scheduleConnectionCheck(0) }

        @JavascriptInterface
        fun shareConnectionDiagnostics() { if (offlineOnly) this@MainActivity.shareConnectionDiagnostics() }

        @JavascriptInterface
        fun startAiVoiceInput() { if (!offlineOnly) beginVoiceInput() }

        @JavascriptInterface
        fun getDiscoveredMacHosts(): String = discoveredMacsJsonArray().toString()

        @JavascriptInterface
        fun refreshDiscoveredMacs() {
            if (!offlineOnly) return
            runOnUiThread {
                stopLanHostDiscovery()
                startLanHostDiscovery()
                probeHotspotLanHosts { pushDiscoveredMacsToWeb() }
            }
        }

        @JavascriptInterface
        fun connectByQrUrl(rawUrl: String) {
            if (!offlineOnly) return
            this@MainActivity.connectByQrUrl(rawUrl)
        }

        @JavascriptInterface
        fun openMacNativeScanner() {
            if (!offlineOnly) return
            ioExecutor.execute {
                val macBase = findRememberedMac().ifBlank {
                    normalizeLanHostBaseUrl(prefs.getString(KEY_MAC_LAN_URL, "").orEmpty())
                }
                runOnUiThread {
                    if (macBase.isNotEmpty() && pairedSessionCookie(macBase).isNotEmpty()) {
                        openWebLocation("$macBase/m#scan")
                    } else {
                        Toast.makeText(this@MainActivity, "请先连接 Mac 后再打开 Mac 原版随手拍", Toast.LENGTH_SHORT).show()
                    }
                }
            }
        }

        @JavascriptInterface
        fun getPendingScanCount(): Int {
            if (!offlineOnly) return 0
            return try {
                val f = File(filesDir, "pending_mac_scans.json")
                if (!f.exists()) 0 else JSONArray(f.readText(Charsets.UTF_8)).length()
            } catch (_: Exception) { 0 }
        }

        @JavascriptInterface
        fun pickAndDropFileToMac() {
            if (!offlineOnly) return
            runOnUiThread {
                if (!isDestroyed) dropFilePicker.launch(arrayOf("*/*"))
            }
        }

        @JavascriptInterface
        fun dropClipboardToMac(text: String) {
            if (!offlineOnly) return
            runOnUiThread { dropClipboardTextToMac(text) }
        }

        @JavascriptInterface
        fun ackMacDropItem(id: String) {
            if (!offlineOnly) return
            ackMacDropItemAsync(id)
        }

        @JavascriptInterface
        fun downloadMacDropItem(id: String, name: String, url: String) {
            if (!offlineOnly) return
            val macBase = normalizeLanHostBaseUrl(prefs.getString(KEY_MAC_LAN_URL, "").orEmpty())
            val resolvedUrl = when {
                isValidHttpUrl(url) -> url
                macBase.isNotEmpty() && url.startsWith("/") -> "$macBase$url"
                macBase.isNotEmpty() && id.isNotBlank() -> "$macBase/__lan/drop/file/${URLEncoder.encode(id, "UTF-8")}"
                else -> ""
            }
            if (resolvedUrl.isEmpty()) return
            val safeName = name.ifBlank { "mac-drop-file" }
            val expectedBytes = synchronized(recentDropItems) {
                recentDropItems.firstOrNull { it.optString("id") == id }
                    ?.let { item ->
                        val s = item.optLong("size", 0L)
                        if (s > 0L) s else item.optLong("sizeBytes", 0L)
                    } ?: 0L
            }
            runOnUiThread {
                val downloadId = enqueueDownload(resolvedUrl, safeName, "application/octet-stream")
                if (id.isNotBlank()) {
                    if (downloadId != null && downloadId > 0L) {
                        upsertPendingDropDownload(id) {
                            it.put("id", id)
                            it.put("downloadId", downloadId)
                            it.put("name", safeName)
                            it.put("url", resolvedUrl)
                            it.put("expectedBytes", expectedBytes)
                            it.put("status", "queued")
                            it.put("error", "")
                        }
                    } else {
                        upsertPendingDropDownload(id) {
                            it.put("id", id)
                            it.put("downloadId", -1L)
                            it.put("name", safeName)
                            it.put("url", resolvedUrl)
                            it.put("expectedBytes", expectedBytes)
                            it.put("status", "failed")
                            it.put("error", "无法启动系统下载任务")
                        }
                    }
                }
            }
        }

        @JavascriptInterface
        fun getPendingDropDownloads(): String {
            if (!offlineOnly) return "{}"
            return synchronized(pendingDropLock) {
                readPendingDropDownloads().toString()
            }
        }

        @JavascriptInterface
        fun copyTextToClipboard(text: String) {
            runOnUiThread {
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("JackYun Drop", text))
                performHaptic("success")
                Toast.makeText(this@MainActivity, "已复制到剪贴板", Toast.LENGTH_SHORT).show()
            }
        }

        @JavascriptInterface
        fun getRecentDropItems(): String {
            if (!offlineOnly) return "[]"
            val arr = JSONArray()
            synchronized(recentDropItems) {
                for (item in recentDropItems) arr.put(item)
            }
            return arr.toString()
        }

        @JavascriptInterface
        fun triggerMacSync(rawUrl: String, rawPin: String) {
            if (!offlineOnly) return
            val targetUrl = rawUrl.trim().ifBlank {
                normalizeLanHostBaseUrl(prefs.getString(KEY_MAC_LAN_URL, "").orEmpty())
            }
            val targetPin = rawPin.trim()
            authenticateAndConnectMacLan(targetUrl, targetPin) { ok, msg, landingUrl ->
                val payload = JSONObject()
                    .put("ok", ok)
                    .put("message", msg)
                    .put("landingUrl", landingUrl)
                    .toString()
                runOnUiThread {
                    val escaped = JSONObject.quote(payload)
                    if (webView.url?.startsWith(offlineFallbackUrl) == true)
                        webView.evaluateJavascript("window.__JACKYUN_SYNC_DONE__ && window.__JACKYUN_SYNC_DONE__(JSON.parse($escaped));", null)
                }
            }
        }

        @JavascriptInterface
        fun syncRememberedMac() {
            if (!offlineOnly) return
            val base = normalizeLanHostBaseUrl(prefs.getString(KEY_MAC_LAN_URL, "").orEmpty())
            if (base.isEmpty()) {
                runOnUiThread { webView.evaluateJavascript("window.__JACKYUN_SYNC_DONE__ && window.__JACKYUN_SYNC_DONE__({ok:false,message:'请先配对 Mac'})", null) }
                return
            }
            if (!rememberedSyncInFlight.compareAndSet(false, true)) return
            ioExecutor.execute {
                val summary = try {
                    val recovered = findRememberedMac()
                    if (recovered.isNotEmpty()) syncOfflinePackWithMac(recovered).put("landingUrl", adaptLandingUrl("$recovered/m"))
                    else JSONObject().put("ok", false).put("error", "Mac 暂未在线或配对已失效，离线记录已保留")
                } catch (_: Exception) {
                    JSONObject().put("ok", false).put("error", "同步失败，离线记录已保留")
                } finally { rememberedSyncInFlight.set(false) }
                val ok = summary.optBoolean("ok")
                setConnectionState(if (ok) "connected" else "sync-error", if (ok) "pack-complete" else "pack-failed")
                val payload = summary.put("message", if (ok) {
                    "已同步 · ${summary.optInt("pending")} 条仍待回传" +
                        if (summary.optInt("conflicts") > 0) " · ${summary.optInt("conflicts")} 项冲突已处理，请查看同步记录" else ""
                } else summary.optString("error", "Mac 暂未连接"))
                runOnUiThread {
                    if (!isDestroyed && webView.url?.startsWith(offlineFallbackUrl) == true)
                        webView.evaluateJavascript("window.__JACKYUN_SYNC_DONE__ && window.__JACKYUN_SYNC_DONE__(JSON.parse(${JSONObject.quote(payload.toString())}));", null)
                }
            }
        }

        @JavascriptInterface
        fun openPairedMacKeepingQueue() {
            if (!offlineOnly) return
            runOnUiThread {
                if (!offlineWebViewMode || isDestroyed) return@runOnUiThread
                val target = webView
                val generation = routeGeneration.get()
                ioExecutor.execute {
                    val base = try { findRememberedMac() } catch (_: Exception) { "" }
                    val verified = base.isNotEmpty() && prefs.getBoolean(KEY_MAC_RESUME_PROOF, false)
                    runOnUiThread {
                        if (isDestroyed || target !== webView || generation != routeGeneration.get() || !offlineWebViewMode) return@runOnUiThread
                        if (verified && syncActivityCount.get() == 0 && !rememberedSyncInFlight.get())
                            openWebLocation(adaptLandingUrl("$base/m"))
                        else Toast.makeText(this@MainActivity, "Mac 尚未通过可信连接验证，或同步正在进行。离线记录已保留。", Toast.LENGTH_LONG).show()
                    }
                }
            }
        }

        @JavascriptInterface
        fun enterLiveMacUrl(rawUrl: String) {
            if (!offlineOnly) return
            val clean = rawUrl.trim()
            val base = normalizeLanHostBaseUrl(clean)
            val saved = normalizeLanHostBaseUrl(prefs.getString(KEY_MAC_LAN_URL, "").orEmpty())
            if (base.isNotEmpty() && base == saved) {
                runOnUiThread {
                    if (isDestroyed || !offlineWebViewMode) return@runOnUiThread
                    val source = webView
                    val generation = routeGeneration.get()
                    ioExecutor.execute {
                        // Verify the paired host again, but do not repeat the completed pack sync.
                        val verified = try { findRememberedMac() } catch (_: Exception) { "" }
                        runOnUiThread {
                            if (isDestroyed || source !== webView || generation != routeGeneration.get() || !offlineWebViewMode) return@runOnUiThread
                            if (verified.isNotEmpty()) openWebLocation(adaptLandingUrl("$verified/m"))
                            else Toast.makeText(this@MainActivity, "Mac 连接已失效，离线数据已保留。", Toast.LENGTH_LONG).show()
                        }
                    }
                }
            }
        }
    }
}
