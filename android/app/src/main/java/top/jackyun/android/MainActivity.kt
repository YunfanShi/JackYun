package top.jackyun.android

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var filePathCallback: ValueCallback<Array<Uri>>? = null

    private val prefs by lazy {
        getSharedPreferences("jackyun_android_prefs", Context.MODE_PRIVATE)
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
        private const val OFFLINE_HOME_URL = "https://appassets.androidplatform.net/assets/www/index.html"
        private const val KEY_SERVER_URL = "server_url"
        private const val CHANNEL_ID = "jackyun_focus_channel"
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.statusBarColor = Color.parseColor("#0A0A0C")
        window.navigationBarColor = Color.parseColor("#0A0A0C")
        createNotificationChannel()
        requestRuntimePermissionsIfNeeded()

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#0A0A0C"))
        }
        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#0A0A0C"))
        }
        root.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        setContentView(root)

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = true
            allowContentAccess = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            cacheMode = WebSettings.LOAD_DEFAULT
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

            override fun onReceivedError(
                view: WebView,
                errorCode: Int,
                description: String?,
                failingUrl: String?
            ) {
                super.onReceivedError(view, errorCode, description, failingUrl)
                val savedServer = prefs.getString(KEY_SERVER_URL, "").orEmpty()
                if (savedServer.isNotEmpty() && failingUrl?.startsWith(savedServer) == true) {
                    runOnUiThread {
                        Toast.makeText(
                            this@MainActivity,
                            "无法连接服务器，已切换回离线模式",
                            Toast.LENGTH_LONG
                        ).show()
                        webView.loadUrl(OFFLINE_HOME_URL)
                    }
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    request.grant(request.resources)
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
                    val intent = fileChooserParams.createIntent()
                    filePickerLauncher.launch(intent)
                    true
                } catch (_: Exception) {
                    this@MainActivity.filePathCallback = null
                    false
                }
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        val savedServer = prefs.getString(KEY_SERVER_URL, "").orEmpty().trim()
        if (savedServer.startsWith("http://") || savedServer.startsWith("https://")) {
            webView.loadUrl(savedServer)
        } else {
            webView.loadUrl(OFFLINE_HOME_URL)
        }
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
            val obj = JSONObject().apply {
                put("platform", "android")
                put("version", BuildConfig.VERSION_NAME)
                put("versionCode", BuildConfig.VERSION_CODE)
                put("sdkInt", Build.VERSION.SDK_INT)
                put("serverUrl", prefs.getString(KEY_SERVER_URL, "").orEmpty())
            }
            return obj.toString()
        }

        @JavascriptInterface
        fun getServerUrl(): String {
            return prefs.getString(KEY_SERVER_URL, "").orEmpty()
        }

        @JavascriptInterface
        fun connectServer(url: String): Boolean {
            val clean = url.trim().trimEnd('/')
            if (!clean.startsWith("http://") && !clean.startsWith("https://")) {
                return false
            }
            prefs.edit().putString(KEY_SERVER_URL, clean).apply()
            runOnUiThread {
                webView.loadUrl(clean)
            }
            return true
        }

        @JavascriptInterface
        fun useOfflineMode() {
            prefs.edit().remove(KEY_SERVER_URL).apply()
            runOnUiThread {
                webView.loadUrl(OFFLINE_HOME_URL)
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
            if (clean.startsWith("http://") || clean.startsWith("https://")) {
                runOnUiThread {
                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(clean))
                    startActivity(intent)
                }
            }
        }
    }
}
