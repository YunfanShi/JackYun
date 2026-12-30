package top.jackyun.android

import android.Manifest
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.drawable.GradientDrawable
import android.graphics.pdf.PdfDocument
import android.graphics.pdf.PdfRenderer
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.util.Base64
import android.view.Gravity
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.text.InputType
import android.webkit.CookieManager
import android.widget.EditText
import android.view.View
import android.widget.Button
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Executors
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Native, offline-first document capture and flattened PDF markup workspace. */
class DocumentStudioActivity : AppCompatActivity() {
    private data class Stroke(val color: Int, val width: Float, val points: MutableList<DocPoint>)
    private data class Page(val original: File, var image: File, val pdf: Boolean,
                            val strokes: MutableList<Stroke> = mutableListOf())
    private val worker = Executors.newSingleThreadExecutor()
    private val pages = mutableListOf<Page>()
    private val draftDir by lazy { File(filesDir, "document_studio").apply { mkdirs() } }
    private var selected = -1
    private var busy = false
    private var pendingCamera: File? = null
    private var burstMode = false
    private var draftReadable = true
    private var exported: File? = null
    private lateinit var preview: PaperView
    private lateinit var info: TextView
    private lateinit var thumbRow: LinearLayout
    private lateinit var readerBtn: Button
    private lateinit var prevPageBtn: Button
    private lateinit var nextPageBtn: Button
    private lateinit var jumpBtn: Button
    private lateinit var zoomBar: LinearLayout
    private lateinit var cropBtn: Button
    private lateinit var inkBtn: Button
    private lateinit var applyBtn: Button
    private lateinit var autoBtn: Button
    private lateinit var undoBtn: Button
    private lateinit var exportBtn: Button
    private lateinit var scanBtn: Button
    private lateinit var galleryBtn: Button
    private lateinit var burstBtn: Button
    private lateinit var pdfBtn: Button
    private lateinit var deleteBtn: Button
    private lateinit var leftBtn: Button
    private lateinit var rightBtn: Button
    private lateinit var shareBtn: Button
    private lateinit var clearBtn: Button
    private lateinit var inkColors: LinearLayout
    private lateinit var macSyncStatus: TextView
    private lateinit var syncMacBtn: Button
    private lateinit var macNativeScanBtn: Button
    private lateinit var autoSyncSwitch: Switch
    private lateinit var syncProgressBar: ProgressBar
    private var macSyncInFlight = false

    private val camera = registerForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val f = pendingCamera
        pendingCamera = null
        if (ok && f != null && f.length() > 0L) {
            importImages(listOf(Uri.fromFile(f)), true)
        } else {
            f?.delete()
            burstMode = false
            setBusy(false)
            if (pages.isNotEmpty() && preview.bitmap == null) selectPage(selected.coerceIn(pages.indices))
        }
    }
    private val cameraPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        if (it) launchCamera() else {
            burstMode = false; toast("请在系统设置中授权相机，或从图库导入。")
        }
    }
    private val photoPicker = registerForActivityResult(ActivityResultContracts.GetMultipleContents()) {
        if (it.isNotEmpty()) importImages(it)
    }
    private val pdfPicker = registerForActivityResult(ActivityResultContracts.OpenDocument()) {
        if (it != null) importPdf(it)
    }
    private val savePdf = registerForActivityResult(ActivityResultContracts.CreateDocument("application/pdf")) { uri ->
        val pdf = exported
        if (uri != null && pdf != null && pdf.exists()) {
            runJob("保存 PDF…", {
                val out = contentResolver.openOutputStream(uri, "wt") ?: error("无法打开保存位置")
                out.use { target -> pdf.inputStream().use { it.copyTo(target) } }
            }) { toast("已保存 PDF") }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        title = "扫描与 PDF 批注"
        pendingCamera = savedInstanceState?.getString("pendingCamera")?.let(::File)
        exported = savedInstanceState?.getString("exported")?.let(::File)
        burstMode = savedInstanceState?.getBoolean("burstMode") == true
        buildUi()
        restoreDraft()
        if (pendingCamera == null && pages.isNotEmpty()) selectPage(selected.coerceIn(pages.indices))
        else refresh()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString("pendingCamera", pendingCamera?.absolutePath)
        outState.putString("exported", exported?.absolutePath)
        outState.putBoolean("burstMode", burstMode)
    }
    override fun onDestroy() {
        super.onDestroy()
        worker.shutdownNow()
        preview.bitmap = null
    }

    private fun dp(n: Int) = (n * resources.displayMetrics.density).roundToInt()
    private fun toast(s: String) = Toast.makeText(this, s, Toast.LENGTH_SHORT).show()
    private fun bar() = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
    }
    private fun scrollBar(parent: LinearLayout): LinearLayout {
        val row = bar()
        val scroller = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false; addView(row) }
        parent.addView(scroller, LinearLayout.LayoutParams(-1, -2))
        return row
    }
    private fun addButton(parent: LinearLayout, label: String, action: () -> Unit): Button =
        Button(this).apply {
            text = label; isAllCaps = false; minHeight = dp(48)
            setOnClickListener { action() }
            parent.addView(this, LinearLayout.LayoutParams(-2, -2))
        }

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val dark = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
            setBackgroundColor(if (dark) Color.rgb(19, 20, 24) else Color.rgb(250, 250, 252))
            setPadding(dp(8), dp(8), dp(8), dp(8))
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            view.setPadding(bars.left + dp(8), bars.top + dp(8), bars.right + dp(8), bars.bottom + dp(8))
            insets
        }
        val header = bar()
        addButton(header, "返回") { finish() }
        val titleView = TextView(this).apply { text = "文档工作台"; textSize = 20f; setPadding(dp(10), 0, 0, 0) }
        header.addView(titleView, LinearLayout.LayoutParams(0, -2, 1f))
        clearBtn = addButton(header, "新建") {
            AlertDialog.Builder(this).setTitle("清空当前草稿？").setMessage("未导出的扫描和批注将被移除。")
                .setNegativeButton("取消", null).setPositiveButton("清空") { _, _ ->
                    pages.clear(); selected = -1; draftReadable = true; persistDraft()
                    preview.bitmap = null; preview.strokes = mutableListOf(); refresh()
                }.show()
        }
        root.addView(header)
        val macCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(10), dp(8), dp(10), dp(8))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#181B28"))
                cornerRadius = dp(14).toFloat()
                setStroke(dp(1), Color.parseColor("#2E3552"))
            }
        }
        val macTopRow = bar()
        macSyncStatus = TextView(this).apply {
            textSize = 12.5f
            setTextColor(Color.parseColor("#C5CEFF"))
        }
        macTopRow.addView(macSyncStatus, LinearLayout.LayoutParams(0, -2, 1f))
        autoSyncSwitch = Switch(this).apply {
            text = "自动同步"
            textSize = 12f
            setTextColor(Color.parseColor("#D5DCF5"))
            isChecked = true
        }
        macTopRow.addView(autoSyncSwitch)
        macCard.addView(macTopRow)
        val macBtnRow = scrollBar(macCard)
        syncMacBtn = addButton(macBtnRow, "📤 同步到 Mac") {
            if (pages.isEmpty()) toast("请先拍照或导入页面")
            else syncPagesToMac(pages.toList(), autoTriggered = false)
        }
        macNativeScanBtn = addButton(macBtnRow, "📷 打开 Mac 原版随手拍") {
            openMacNativeScanner()
        }
        syncProgressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
            visibility = View.GONE
        }
        macCard.addView(syncProgressBar, LinearLayout.LayoutParams(-1, dp(4)).apply { topMargin = dp(4) })
        root.addView(macCard, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(6) })
        val importBar = scrollBar(root)
        scanBtn = addButton(importBar, "＋拍照") { requestCamera() }
        burstBtn = addButton(importBar, "连拍") {
            burstMode = true
            requestCamera()
        }
        galleryBtn = addButton(importBar, "图库多选") { photoPicker.launch("image/*") }
        pdfBtn = addButton(importBar, "打开 PDF") { pdfPicker.launch(arrayOf("application/pdf")) }
        info = TextView(this).apply { textSize = 13f; setPadding(dp(6), dp(4), dp(6), dp(4)) }
        root.addView(info)
        preview = PaperView(this)
        root.addView(preview, LinearLayout.LayoutParams(-1, 0, 1f))
        val navigation = bar()
        prevPageBtn = addButton(navigation, "‹ 上页") { selectPage(selected - 1) }
        jumpBtn = addButton(navigation, "页码") { jumpPage() }
        jumpBtn.layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
        nextPageBtn = addButton(navigation, "下页 ›") { selectPage(selected + 1) }
        root.addView(navigation)
        thumbRow = scrollBar(root)
        // Short documents get one-tap page tabs; long PDFs use the page jump instead.
        zoomBar = scrollBar(root)
        addButton(zoomBar, "− 缩小") { preview.zoomBy(1f / 1.4f) }
        addButton(zoomBar, "＋ 放大") { preview.zoomBy(1.4f) }
        addButton(zoomBar, "适合屏幕") { preview.resetViewport() }
        val edit = scrollBar(root)
        cropBtn = addButton(edit, "校正四角") { enterCrop() }
        autoBtn = addButton(edit, "自动寻边") {
            preview.bitmap?.let {
                val detected = autoQuad(it)
                preview.quad = detected ?: DocumentGeometry.fullPage()
                preview.invalidate()
                if (detected == null) toast("未识别到可靠边界，请手动拖动四角。")
            }
        }
        applyBtn = addButton(edit, "裁切校正") { applyCrop() }
        readerBtn = addButton(edit, "阅读 / 移动") {
            preview.editMode = true
            preview.reading = true
            preview.invalidate(); refresh()
        }
        inkBtn = addButton(edit, "批注笔") {
            val page = pages.getOrNull(selected) ?: return@addButton
            fun ink() {
                preview.editMode = true
                preview.reading = false
                preview.strokes = page.strokes
                preview.invalidate(); refresh()
            }
            if (!preview.editMode && page.image != page.original) {
                runJob("恢复当前校正版…", { decodeOriented(page.image, 1600) }) { bitmap ->
                    preview.bitmap = bitmap; ink()
                }
            } else ink()
        }
        undoBtn = addButton(edit, "撤销笔画") {
            val strokes = pages.getOrNull(selected)?.strokes ?: return@addButton
            if (strokes.isNotEmpty()) { strokes.removeAt(strokes.lastIndex); persistDraft(); preview.invalidate() }
        }
        inkColors = scrollBar(root)
        listOf("黑" to Color.BLACK, "红" to Color.rgb(207, 42, 55), "蓝" to Color.rgb(29, 92, 200), "荧光笔" to Color.argb(110, 245, 204, 16)).forEach { (label, color) ->
            addButton(inkColors, label) {
                preview.inkColor = color
                preview.inkWidth = if (Color.alpha(color) < 255) .018f else .0035f
                toast("已选 $label")
            }
        }
        val actions = scrollBar(root)
        exportBtn = addButton(actions, "导出 PDF") { makePdf(false) }
        shareBtn = addButton(actions, "分享 PDF") { makePdf(true) }
        leftBtn = addButton(actions, "左移页") { move(-1) }
        rightBtn = addButton(actions, "右移页") { move(1) }
        deleteBtn = addButton(actions, "移除页") {
            AlertDialog.Builder(this).setTitle("移除这一页？").setNegativeButton("取消", null)
                .setPositiveButton("移除") { _, _ ->
                    if (selected in pages.indices) {
                        pages.removeAt(selected); persistDraft()
                        if (pages.isEmpty()) {
                            selected = -1; preview.bitmap = null; preview.strokes = mutableListOf(); refresh()
                        } else selectPage(selected.coerceIn(pages.indices))
                    }
                }.show()
        }
        setContentView(root)
    }

    private fun refresh(message: String? = null) {
        val has = selected in pages.indices
        val editMode = preview.editMode
        val reading = preview.reading
        val isPdf = pages.getOrNull(selected)?.pdf == true
        info.text = message ?: if (!has) "拍摄多页、导入图片或 PDF，离线也能使用。"
        else if (editMode && reading) "第 ${selected + 1}/${pages.size} 页 · 双指缩放，拖动阅读"
        else if (editMode) "第 ${selected + 1}/${pages.size} 页 · 手写批注；双指缩放"
        else "第 ${selected + 1}/${pages.size} 页 · 拖动四个角，确认后透视校正"
        listOf(scanBtn, burstBtn, galleryBtn, pdfBtn).forEach { it.isEnabled = !busy && draftReadable }
        clearBtn.isEnabled = !busy
        val macConn = getMacConnection()
        val pendingQueued = pendingScanQueueCount()
        if (!macSyncInFlight) {
            macSyncStatus.text = if (macConn != null) {
                val host = Uri.parse(macConn.first).host ?: macConn.first
                "● Mac 已就绪 ($host)" + if (pendingQueued > 0) " · $pendingQueued 份待传" else ""
            } else {
                "○ 离线模式（扫描将暂存，连 Mac 后自动同步）" + if (pendingQueued > 0) " · $pendingQueued 份待传" else ""
            }
        }
        syncMacBtn.isEnabled = has && !busy && !macSyncInFlight
        macNativeScanBtn.visibility = if (macConn != null) View.VISIBLE else View.GONE
        macNativeScanBtn.isEnabled = macConn != null && !busy
        listOf(cropBtn, inkBtn, readerBtn, deleteBtn, exportBtn, shareBtn).forEach { it.isEnabled = has && !busy }
        cropBtn.visibility = if (has && editMode && !isPdf) View.VISIBLE else View.GONE
        autoBtn.visibility = if (has && !editMode) View.VISIBLE else View.GONE
        applyBtn.visibility = if (has && !editMode) View.VISIBLE else View.GONE
        readerBtn.visibility = if (has && editMode && !reading) View.VISIBLE else View.GONE
        inkBtn.visibility = if (has && (!editMode || reading)) View.VISIBLE else View.GONE
        undoBtn.visibility = if (has && editMode && !reading) View.VISIBLE else View.GONE
        zoomBar.visibility = if (has && editMode) View.VISIBLE else View.GONE
        for (i in 0 until zoomBar.childCount) zoomBar.getChildAt(i).isEnabled = !busy
        autoBtn.isEnabled = has && !busy && !editMode
        applyBtn.isEnabled = has && !busy && !editMode
        undoBtn.isEnabled = has && !busy && editMode
        inkColors.visibility = if (has && editMode && !reading) View.VISIBLE else View.GONE
        for (i in 0 until inkColors.childCount) inkColors.getChildAt(i).isEnabled = !busy
        leftBtn.isEnabled = !busy && selected > 0
        rightBtn.isEnabled = !busy && selected in 0 until pages.lastIndex
        preview.isEnabled = has && !busy
        prevPageBtn.isEnabled = has && !busy && selected>0
        nextPageBtn.isEnabled = has && !busy && selected<pages.lastIndex
        jumpBtn.isEnabled = has && !busy
        jumpBtn.text = if (has) "${selected+1} / ${pages.size}" else "无页面"
        thumbRow.visibility = if (pages.size in 2..12) View.VISIBLE else View.GONE
        thumbRow.removeAllViews()
        if (pages.size in 2..12) pages.forEachIndexed { i, _ ->
            val b = addButton(thumbRow, if (i == selected) "● ${i + 1}" else "${i + 1}") { selectPage(i) }
            b.isEnabled = !busy
        }
    }

    private fun jumpPage() {
        if (busy || pages.isEmpty()) return
        val input = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER
            hint = "1 – ${pages.size}"
            setText((selected+1).toString()); selectAll()
        }
        val dialog=AlertDialog.Builder(this).setTitle("跳转页面").setView(input)
            .setNegativeButton("取消",null).setPositiveButton("跳转",null).create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val page=input.text.toString().toIntOrNull()
                if (page == null || page !in 1..pages.size) input.error="请输入 1 – ${pages.size}"
                else { dialog.dismiss(); selectPage(page-1) }
            }
        }
        dialog.show()
    }
    private fun setBusy(value: Boolean, message: String? = null) {
        busy = value
        refresh(message)
    }
    private fun <T> runJob(label: String, task: () -> T, finished: (T) -> Unit) {
        if (busy) return
        setBusy(true, label)
        worker.execute {
            try {
                val result = task()
                runOnUiThread { if (!isDestroyed && !isFinishing) { setBusy(false); finished(result) } }
            } catch (e: Exception) {
                runOnUiThread { if (!isDestroyed && !isFinishing) { setBusy(false); toast("操作失败：${e.message ?: "无法读取文档"}") } }
            }
        }
    }

    private fun requestCamera() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) launchCamera()
        else cameraPermission.launch(Manifest.permission.CAMERA)
    }
    private fun launchCamera() {
        if (busy) return
        if (pages.size >= 60) { burstMode = false; toast("已达到 60 页，请先导出。"); return }
        try {
            val f = File(cacheDir, "camera_captures").apply { mkdirs() }.let { File(it, "${UUID.randomUUID()}.jpg") }
            pendingCamera = f
            val uri = FileProvider.getUriForFile(this, "${BuildConfig.APPLICATION_ID}.fileprovider", f)
            camera.launch(uri)
        } catch (e: Exception) { pendingCamera = null; burstMode = false; toast("无法打开相机：${e.message}") }
    }
    private fun artifact(ext: String = ".jpg") = File(draftDir, UUID.randomUUID().toString() + ext)
    private fun importImages(uris: List<Uri>, cleanupCamera: Boolean = false) {
        val available = (60 - pages.size).coerceAtLeast(0)
        if (available == 0) { toast("每份文档最多 60 页，请先导出。"); return }
        if (uris.size > available) toast("仅导入剩余可用的 $available 页。")
        runJob("读取照片…", {
            val added = mutableListOf<Page>()
            var failed = 0
            uris.take(available).forEach { uri ->
                val tmp = artifact(".import")
                try {
                    val input = if (uri.scheme == "file") File(uri.path!!).inputStream() else contentResolver.openInputStream(uri) ?: error("无法读取图片")
                    input.use { source ->
                        tmp.outputStream().use { out ->
                            val buffer = ByteArray(32768)
                            var total = 0L
                            while (true) {
                                val n = source.read(buffer); if (n < 0) break
                                total += n; require(total <= 64L * 1024 * 1024) { "单张图片超过 64MB" }; out.write(buffer, 0, n)
                            }
                        }
                    }
                    val raw = decodeOriented(tmp, 3200)
                    val file = artifact()
                    try { writeBitmap(raw, file); added.add(Page(file, file, false)) } finally { raw.recycle() }
                } catch (_: Exception) { failed++ }
                finally { tmp.delete(); if (cleanupCamera) uri.path?.let { File(it).delete() } }
            }
            Pair(added, failed)
        }) { (added, failures) ->
            pages.addAll(added)
            if (added.isNotEmpty()) selected = pages.size - added.size
            persistDraft()
            if (failures > 0) toast("$failures 张照片读取失败，其他照片已保留。")
            if (cleanupCamera && burstMode && added.isNotEmpty() && pages.size < 60) {
                preview.bitmap = null; refresh("连拍 · 已保存 ${pages.size} 页，取消拍摄即可结束")
                launchCamera()
            } else {
                burstMode = false
                if (added.isNotEmpty()) {
                    selectPage(selected)
                    if (autoSyncSwitch.isChecked) syncPagesToMac(added, autoTriggered = true)
                }
            }
        }
    }

    private fun importPdf(uri: Uri) {
        val available = (60 - pages.size).coerceAtLeast(0)
        if (available == 0) { toast("每份文档最多 60 页，请先导出。"); return }
        runJob("读取 PDF 页面…", {
            val temp = artifact(".pdf.import")
            val added = mutableListOf<Page>()
            try {
                val input = contentResolver.openInputStream(uri) ?: error("无法打开文件")
                input.use { source -> temp.outputStream().use { out ->
                    val buf = ByteArray(32768); var total = 0L
                    while (true) {
                        val n = source.read(buf); if (n < 0) break
                        total += n; require(total <= 100L * 1024 * 1024) { "PDF 超过 100MB" }; out.write(buf, 0, n)
                    }
                } }
                var skipped = 0
                ParcelFileDescriptor.open(temp, ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
                    PdfRenderer(fd).use { renderer ->
                        skipped = (renderer.pageCount - available).coerceAtLeast(0)
                        for (i in 0 until min(available, renderer.pageCount)) {
                            renderer.openPage(i).use { page ->
                                val scale = 2200f / max(page.width, page.height)
                                val bmp = Bitmap.createBitmap(max(1, (page.width * scale).roundToInt()), max(1, (page.height * scale).roundToInt()), Bitmap.Config.ARGB_8888)
                                try {
                                    bmp.eraseColor(Color.WHITE)
                                    page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                                    val image = artifact(); writeBitmap(bmp, image); added.add(Page(image, image, true))
                                } finally { bmp.recycle() }
                            }
                        }
                    }
                }
                Pair(added, skipped)
            } finally { temp.delete() }
        }) { (added, skipped) ->
            pages.addAll(added); persistDraft()
            if (added.isNotEmpty()) selectPage(pages.size - added.size)
            if (skipped > 0) toast("已导入前 ${added.size} 页，剩余 $skipped 页超出文档上限。")
            AlertDialog.Builder(this).setTitle("PDF 批注说明")
                .setMessage("原 PDF 不会修改。批注保存在本地草稿，导出会创建包含手写笔迹的平面 PDF 副本（不保留可搜索文字和原有交互表单）。")
                .setPositiveButton("了解", null).show()
        }
    }

    private fun decodeOriented(file: File, limit: Int): Bitmap {
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, options)
        require(options.outWidth > 0 && options.outHeight > 0) { "图片格式无效" }
        var sample = 1
        while (max(options.outWidth, options.outHeight) / sample > limit * 1.4f) sample *= 2
        val decoded = BitmapFactory.decodeFile(file.absolutePath, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: error("无法解码图片")
        val orientation = try { ExifInterface(file.absolutePath).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL) }
            catch (_: Exception) { ExifInterface.ORIENTATION_NORMAL }
        val m = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> m.setScale(-1f, 1f)
            ExifInterface.ORIENTATION_ROTATE_180 -> m.setRotate(180f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> m.setScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> { m.setRotate(90f); m.postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_ROTATE_90 -> m.setRotate(90f)
            ExifInterface.ORIENTATION_TRANSVERSE -> { m.setRotate(-90f); m.postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_ROTATE_270 -> m.setRotate(270f)
        }
        val oriented = if (!m.isIdentity) Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, m, true) else decoded
        if (oriented !== decoded) decoded.recycle()
        val scale = min(1f, limit.toFloat() / max(oriented.width, oriented.height))
        if (scale == 1f) return oriented
        return Bitmap.createScaledBitmap(oriented, max(1, (oriented.width * scale).roundToInt()), max(1, (oriented.height * scale).roundToInt()), true).also { if (it !== oriented) oriented.recycle() }
    }
    private fun writeBitmap(bitmap: Bitmap, file: File) {
        file.outputStream().use { require(bitmap.compress(Bitmap.CompressFormat.JPEG, 94, it)) { "保存图片失败" } }
    }
    private fun autoQuad(bitmap: Bitmap): List<DocPoint>? {
        val scale = min(1f, 112f / max(bitmap.width, bitmap.height))
        val sample = Bitmap.createScaledBitmap(bitmap, max(10, (bitmap.width * scale).roundToInt()), max(10, (bitmap.height * scale).roundToInt()), true)
        val values = IntArray(sample.width * sample.height)
        sample.getPixels(values, 0, sample.width, 0, 0, sample.width, sample.height)
        for (i in values.indices) {
            val color = values[i]
            values[i] = (Color.red(color) * 299 + Color.green(color) * 587 + Color.blue(color) * 114) / 1000
        }
        return DocumentGeometry.detect(values, sample.width, sample.height).also { if (sample !== bitmap) sample.recycle() }
    }
    private fun selectPage(i: Int) {
        if (busy || i !in pages.indices) return
        // Continue the current reading or ink mode across pages of one PDF.
        val wasPdf = pages.getOrNull(selected)?.pdf==true && preview.bitmap!=null
        val keepReading = preview.reading
        selected = i; persistDraft()
        val page = pages[i]
        runJob("加载第 ${i + 1} 页…", {
            val bitmap = decodeOriented(page.image, if (page.pdf) 2200 else 1600)
            val shouldCrop = !page.pdf && page.image == page.original && page.strokes.isEmpty()
            Triple(bitmap, shouldCrop, if (shouldCrop) autoQuad(bitmap) else null)
        }) { (bitmap, crop, quad) ->
            preview.bitmap = bitmap
            preview.strokes = page.strokes
            preview.editMode = !crop
            preview.reading = page.pdf && (!wasPdf || keepReading)
            preview.quad = quad ?: DocumentGeometry.fullPage()
            preview.invalidate(); refresh()
        }
    }
    private fun enterCrop() {
        val page = pages.getOrNull(selected) ?: return
        if (page.pdf) { toast("PDF 页面请直接批注。"); return }
        fun start() {
            runJob("读取原始照片…", {
                val bitmap = decodeOriented(page.original, 1600)
                Pair(bitmap, autoQuad(bitmap))
            }) { (bitmap, quad) ->
                preview.bitmap = bitmap; preview.editMode = false; preview.reading=false; preview.quad = quad ?: DocumentGeometry.fullPage()
                preview.strokes = mutableListOf(); preview.invalidate(); refresh()
            }
        }
        if (page.strokes.isEmpty()) start() else AlertDialog.Builder(this).setTitle("重新校正")
            .setMessage("应用新的裁切将清除当前页批注，避免笔迹错位。").setNegativeButton("取消", null).setPositiveButton("继续") { _, _ -> start() }.show()
    }
    private fun applyCrop() {
        val page = pages.getOrNull(selected) ?: return
        val quad = preview.quad.toList()
        if (!DocumentGeometry.isValid(quad)) { toast("请将四角调成有效四边形。"); return }
        runJob("透视校正…", {
            val raw = decodeOriented(page.original, 3200)
            try {
                val (w, h) = DocumentGeometry.correctedSize(quad, raw.width, raw.height)
                val src = quad.flatMap { listOf(it.x * raw.width, it.y * raw.height) }.toFloatArray()
                val dst = floatArrayOf(0f, 0f, w.toFloat(), 0f, w.toFloat(), h.toFloat(), 0f, h.toFloat())
                val matrix = Matrix()
                check(matrix.setPolyToPoly(src, 0, dst, 0, 4)) { "透视矩阵无效" }
                val corrected = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                try {
                    corrected.eraseColor(Color.WHITE)
                    Canvas(corrected).drawBitmap(raw, matrix, Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG))
                    artifact().also { writeBitmap(corrected, it) }
                } finally { corrected.recycle() }
            } finally { raw.recycle() }
        }) { file ->
            page.image = file; page.strokes.clear(); persistDraft(); selectPage(selected)
            if (autoSyncSwitch.isChecked && getMacConnection() != null) {
                syncPagesToMac(listOf(page), autoTriggered = true)
            }
        }
    }
    private fun move(delta: Int) {
        val index = selected + delta
        if (index !in pages.indices || selected !in pages.indices) return
        val page = pages.removeAt(selected)
        pages.add(index, page); selected = index; persistDraft(); refresh()
    }

    private fun persistDraft() {
        if (!draftReadable) return
        try {
            val state = JSONObject().put("selected", selected).put("pages", JSONArray().apply {
                pages.forEach { page ->
                    put(JSONObject().put("original", page.original.name).put("image", page.image.name).put("pdf", page.pdf)
                        .put("strokes", JSONArray().apply {
                            page.strokes.forEach { stroke ->
                                put(JSONObject().put("color", stroke.color).put("width", stroke.width.toDouble())
                                    .put("points", JSONArray().apply { stroke.points.forEach { p -> put(JSONArray().put(p.x.toDouble()).put(p.y.toDouble())) } }))
                            }
                        }))
                }
            })
            val atom = android.util.AtomicFile(File(draftDir, "draft.json"))
            val out = atom.startWrite()
            try { out.write(state.toString().toByteArray(Charsets.UTF_8)); atom.finishWrite(out) }
            catch (e: Exception) { atom.failWrite(out); throw e }
            // Delete only unused generated images once the metadata is durably saved.
            val referenced = pages.flatMap { listOf(it.image.name, it.original.name) }.toSet()
            draftDir.listFiles()?.filter { it.name.endsWith(".jpg") && it.name !in referenced }?.forEach { it.delete() }
        } catch (_: Exception) { toast("草稿保存失败，请尽快导出 PDF。") }
    }
    private fun restoreDraft() {
        try {
            val state = JSONObject(android.util.AtomicFile(File(draftDir, "draft.json")).readFully().toString(Charsets.UTF_8))
            val rows = state.getJSONArray("pages")
            for (i in 0 until min(rows.length(), 60)) {
                val row = rows.getJSONObject(i)
                fun file(key: String): File {
                    val name = row.getString(key)
                    require(Regex("^[0-9a-f-]+\\.jpg$").matches(name))
                    return File(draftDir, name)
                }
                val source = file("original"); val image = file("image")
                if (!source.isFile || !image.isFile) continue
                val strokes = mutableListOf<Stroke>()
                val all = row.optJSONArray("strokes") ?: JSONArray()
                for (j in 0 until all.length()) {
                    val item = all.getJSONObject(j); val arr = item.getJSONArray("points")
                    val points = mutableListOf<DocPoint>()
                    for (k in 0 until arr.length()) { val p = arr.getJSONArray(k); points.add(DocPoint(p.getDouble(0).toFloat(), p.getDouble(1).toFloat())) }
                    strokes.add(Stroke(item.getInt("color"), item.getDouble("width").toFloat(), points))
                }
                pages.add(Page(source, image, row.optBoolean("pdf"), strokes))
            }
            selected = state.optInt("selected", 0)
        } catch (_: java.io.FileNotFoundException) { } catch (_: Exception) {
            draftReadable = false
            pages.clear(); selected = -1
            toast("无法读取上次草稿，已有文件未删除。可在确认后新建文档。")
        }
    }

    private fun makePdf(share: Boolean) {
        if (pages.isEmpty()) return
        runJob("生成 PDF 副本…", {
            val out = File(cacheDir, "exports").apply { mkdirs() }.let { File(it, "JackYun-${System.currentTimeMillis()}.pdf") }
            val pdf = PdfDocument()
            try {
                pages.forEachIndexed { index, p ->
                    val bmp = decodeOriented(p.image, 2600)
                    try {
                        // Preserve each rendered page's aspect ratio; limit PDF page points to A4 long edge.
                        val scale = 842f / max(bmp.width, bmp.height)
                        val w = max(1, (bmp.width * scale).roundToInt()); val h = max(1, (bmp.height * scale).roundToInt())
                        val page = pdf.startPage(PdfDocument.PageInfo.Builder(w, h, index + 1).create())
                        val rect = RectF(0f, 0f, w.toFloat(), h.toFloat())
                        page.canvas.drawColor(Color.WHITE)
                        page.canvas.drawBitmap(bmp, null, rect, Paint(Paint.FILTER_BITMAP_FLAG))
                        drawStrokes(page.canvas, rect, p.strokes)
                        pdf.finishPage(page)
                    } finally { bmp.recycle() }
                }
                out.outputStream().use { pdf.writeTo(it) }
                out
            } catch (e: Exception) { out.delete(); throw e }
            finally { pdf.close() }
        }) { file ->
            exported = file
            if (share) {
                val uri = FileProvider.getUriForFile(this, "${BuildConfig.APPLICATION_ID}.fileprovider", file)
                val intent = Intent(Intent.ACTION_SEND).apply {
                    type = "application/pdf"; putExtra(Intent.EXTRA_STREAM, uri); clipData = ClipData.newRawUri(file.name, uri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                startActivity(Intent.createChooser(intent, "分享 PDF（也可以选择 JackYun → 发送 Mac）"))
            } else savePdf.launch(file.name)
        }
    }

    private fun getMacConnection(): Pair<String, String>? {
        val prefs = getSharedPreferences("jackyun_android_prefs", Context.MODE_PRIVATE)
        val raw = prefs.getString("mac_lan_url", "").orEmpty().trim().trimEnd('/')
        if (raw.isEmpty()) return null
        val cookie = try { CookieManager.getInstance().getCookie(raw).orEmpty() } catch (_: Exception) { "" }
        if (!cookie.contains("jackyun_lan_session=")) return null
        return Pair(raw, cookie)
    }

    private fun openMacNativeScanner() {
        val macConn = getMacConnection()
        if (macConn == null) {
            toast("请先在主页连接 Mac 后再打开 Mac 原版随手拍")
            return
        }
        val targetUrl = "${macConn.first}/m#scan"
        val intent = Intent(this, MainActivity::class.java).apply {
            action = Intent.ACTION_VIEW
            data = Uri.parse(targetUrl)
            addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        startActivity(intent)
        finish()
    }

    private fun pendingScanQueueCount(): Int {
        return try {
            val f = File(filesDir, "pending_mac_scans.json")
            if (!f.exists()) 0 else JSONArray(f.readText(Charsets.UTF_8)).length()
        } catch (_: Exception) { 0 }
    }

    private fun flattenPageToJpegBytes(page: Page, maxEdge: Int = 1800, quality: Int = 84): ByteArray {
        val bmp = decodeOriented(page.image, maxEdge)
        return try {
            val rendered = if (page.strokes.isEmpty()) bmp else {
                val copy = bmp.copy(Bitmap.Config.ARGB_8888, true)
                drawStrokes(Canvas(copy), RectF(0f, 0f, copy.width.toFloat(), copy.height.toFloat()), page.strokes)
                copy
            }
            try {
                ByteArrayOutputStream().use { out ->
                    rendered.compress(Bitmap.CompressFormat.JPEG, quality, out)
                    out.toByteArray()
                }
            } finally {
                if (rendered !== bmp) rendered.recycle()
            }
        } finally {
            bmp.recycle()
        }
    }

    private fun queueScanOffline(title: String, jpegPages: List<ByteArray>) {
        val dir = File(filesDir, "pending_scans").apply { mkdirs() }
        val fileNames = JSONArray()
        jpegPages.forEachIndexed { idx, bytes ->
            val name = "scan_${System.currentTimeMillis()}_${idx}_${UUID.randomUUID().toString().take(6)}.jpg"
            File(dir, name).writeBytes(bytes)
            fileNames.put(name)
        }
        val queueFile = File(filesDir, "pending_mac_scans.json")
        val arr = try {
            if (queueFile.exists()) JSONArray(queueFile.readText(Charsets.UTF_8)) else JSONArray()
        } catch (_: Exception) { JSONArray() }
        arr.put(JSONObject().apply {
            put("id", UUID.randomUUID().toString())
            put("title", title)
            put("createdAt", System.currentTimeMillis())
            put("files", fileNames)
        })
        queueFile.writeText(arr.toString(), Charsets.UTF_8)
    }

    private fun syncPagesToMac(targetPages: List<Page>, autoTriggered: Boolean) {
        if (targetPages.isEmpty() || macSyncInFlight) return
        val macConn = getMacConnection()
        val stamp = SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.getDefault()).format(Date())
        val scanTitle = "Android 扫描 $stamp (${targetPages.size}页)"
        val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim()

        macSyncInFlight = true
        syncProgressBar.visibility = View.VISIBLE
        syncProgressBar.progress = 10
        macSyncStatus.text = if (macConn != null) "正在准备 ${targetPages.size} 页并同步到 Mac…" else "离线模式 · 正在加入待同步队列…"
        syncMacBtn.isEnabled = false

        worker.execute {
            try {
                val jpegList = mutableListOf<ByteArray>()
                val pagesJson = JSONArray()
                targetPages.forEachIndexed { idx, page ->
                    val bytes = flattenPageToJpegBytes(page)
                    jpegList.add(bytes)
                    val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                    pagesJson.put(JSONObject().put("dataUrl", "data:image/jpeg;base64,$b64"))
                    val pct = 15 + ((idx + 1) * 45 / targetPages.size)
                    runOnUiThread {
                        if (!isDestroyed) {
                            syncProgressBar.progress = pct
                            macSyncStatus.text = "正在编码第 ${idx + 1}/${targetPages.size} 页…"
                        }
                    }
                }

                if (macConn == null) {
                    queueScanOffline(scanTitle, jpegList)
                    runOnUiThread {
                        if (!isDestroyed) {
                            macSyncInFlight = false
                            syncProgressBar.visibility = View.GONE
                            toast("📥 已加入离线同步队列，连接 Mac 后自动上传")
                            refresh()
                        }
                    }
                    return@execute
                }

                val (macBase, cookie) = macConn
                runOnUiThread {
                    if (!isDestroyed) {
                        syncProgressBar.progress = 70
                        macSyncStatus.text = "正在上传到 Mac ($macBase)…"
                    }
                }

                var uploadedOk = false
                var statusCode = 0
                var conn: HttpURLConnection? = null
                try {
                    val body = JSONObject().apply {
                        put("title", scanTitle)
                        put("pages", pagesJson)
                        put("deviceName", deviceName)
                    }.toString().toByteArray(Charsets.UTF_8)
                    conn = (URL("$macBase/__lan/scan/upload").openConnection() as HttpURLConnection).apply {
                        requestMethod = "POST"
                        instanceFollowRedirects = false
                        doOutput = true
                        connectTimeout = 6000
                        readTimeout = 25000
                        setRequestProperty("Cookie", cookie)
                        setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    }
                    conn.outputStream.use { it.write(body) }
                    statusCode = conn.responseCode
                    uploadedOk = statusCode in 200..299
                } finally {
                    conn?.disconnect()
                }

                // Fallback for older Mac servers that only expose /__lan_upload
                if (!uploadedOk && statusCode == 404) {
                    var allFallbackOk = true
                    jpegList.forEachIndexed { idx, bytes ->
                        var fc: HttpURLConnection? = null
                        try {
                            val fname = "JackYun-Scan-${System.currentTimeMillis()}-p${idx + 1}.jpg"
                            fc = (URL("$macBase/__lan_upload").openConnection() as HttpURLConnection).apply {
                                requestMethod = "POST"
                                instanceFollowRedirects = false
                                doOutput = true
                                connectTimeout = 6000
                                readTimeout = 20000
                                setRequestProperty("Cookie", cookie)
                                setRequestProperty("X-File-Name", URLEncoder.encode(fname, "UTF-8").replace("+", "%20"))
                                setRequestProperty("Content-Type", "image/jpeg")
                            }
                            fc.outputStream.use { it.write(bytes) }
                            if (fc.responseCode !in 200..299) allFallbackOk = false
                        } finally {
                            fc?.disconnect()
                        }
                    }
                    uploadedOk = allFallbackOk
                }

                if (!uploadedOk) {
                    queueScanOffline(scanTitle, jpegList)
                }

                runOnUiThread {
                    if (!isDestroyed) {
                        macSyncInFlight = false
                        syncProgressBar.progress = 100
                        syncProgressBar.visibility = View.GONE
                        if (uploadedOk) {
                            toast("✅ 已同步到 Mac（${targetPages.size} 页）")
                            macSyncStatus.text = "✅ 已同步到 Mac · $stamp"
                        } else {
                            toast(if (autoTriggered) "Mac 暂未响应，已加入离线队列稍后自动同步" else "上传失败（HTTP $statusCode），已暂存离线队列")
                        }
                        refresh()
                    }
                }
            } catch (e: Exception) {
                runOnUiThread {
                    if (!isDestroyed) {
                        macSyncInFlight = false
                        syncProgressBar.visibility = View.GONE
                        toast("同步异常：${e.message ?: "网络不可用"}")
                        refresh()
                    }
                }
            }
        }
    }

    private fun drawStrokes(canvas: Canvas, rect: RectF, strokes: List<Stroke>) {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND
        }
        canvas.save(); canvas.clipRect(rect)
        for (stroke in strokes) {
            if (stroke.points.isEmpty()) continue
            paint.color = stroke.color; paint.strokeWidth = max(1f, stroke.width * min(rect.width(), rect.height()))
            val path = Path()
            stroke.points.forEachIndexed { i, p ->
                val x = rect.left + p.x * rect.width(); val y = rect.top + p.y * rect.height()
                if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
            }
            if (stroke.points.size == 1) {
                val p = stroke.points[0]
                canvas.drawPoint(rect.left + p.x * rect.width(), rect.top + p.y * rect.height(), paint)
            } else canvas.drawPath(path, paint)
        }
        canvas.restore()
    }

    private inner class PaperView(context: android.content.Context) : View(context) {
        var bitmap: Bitmap? = null
            set(value) { if (field !== value) field?.recycle(); field = value; resetViewport() }
        var quad = DocumentGeometry.fullPage()
        var editMode = false
        var reading = false
        private var zoom = 1f
        private var panX = 0f
        private var panY = 0f
        private var touchX = 0f
        private var touchY = 0f
        private var multiGesture = false
        private val scaler = ScaleGestureDetector(context,object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            override fun onScale(detector:ScaleGestureDetector):Boolean {
                if (!editMode) return false
                zoomBy(detector.scaleFactor,detector.focusX,detector.focusY)
                return true
            }
        })
        fun resetViewport() {
            zoom=1f;panX=0f;panY=0f
            activeStroke=null;multiGesture=false;corner=-1;invalidate()
        }
        fun zoomBy(factor:Float,focusX:Float=width/2f,focusY:Float=height/2f) {
            if (!editMode || bitmap==null) return
            val next=(zoom*factor).coerceIn(1f,5f)
            val ratio=next/zoom
            panX=(panX+width/2f-focusX)*ratio+focusX-width/2f
            panY=(panY+height/2f-focusY)*ratio+focusY-height/2f
            zoom=next
            invalidate()
        }
        var strokes = mutableListOf<Stroke>()
        var inkColor = Color.rgb(207, 42, 55)
        var inkWidth = .0035f
        private var corner = -1
        private var activeStroke: Stroke? = null
        private val imageRect = RectF()
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        init { setBackgroundColor(Color.rgb(35, 37, 42)); contentDescription = "文档预览，拖动角点裁切或使用批注笔" }
        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val bmp = bitmap ?: return
            val scale = min((width - dp(28)).coerceAtLeast(1).toFloat() / bmp.width, (height - dp(28)).coerceAtLeast(1).toFloat() / bmp.height)
            val z=if (editMode) zoom else 1f
            val w = bmp.width * scale*z; val h = bmp.height * scale*z
            val maxX=((w-width)/2f).coerceAtLeast(0f)
            val maxY=((h-height)/2f).coerceAtLeast(0f)
            panX=panX.coerceIn(-maxX,maxX); panY=panY.coerceIn(-maxY,maxY)
            imageRect.set((width - w) / 2+panX, (height - h) / 2+panY, (width + w) / 2+panX, (height + h) / 2+panY)
            paint.style = Paint.Style.FILL
            canvas.drawBitmap(bmp, null, imageRect, paint)
            if (editMode) drawStrokes(canvas, imageRect, strokes)
            else {
                val path = Path()
                quad.forEachIndexed { i, p ->
                    val x = imageRect.left + p.x * w; val y = imageRect.top + p.y * h
                    if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
                }
                path.close()
                paint.color = Color.rgb(59, 190, 245); paint.style = Paint.Style.STROKE; paint.strokeWidth = dp(2).toFloat()
                canvas.drawPath(path, paint)
                paint.style = Paint.Style.FILL
                quad.forEach { p ->
                    val x = imageRect.left + p.x * w; val y = imageRect.top + p.y * h
                    paint.color = Color.WHITE; canvas.drawCircle(x, y, dp(9).toFloat(), paint)
                    paint.color = Color.rgb(35, 125, 215); canvas.drawCircle(x, y, dp(5).toFloat(), paint)
                }
            }
        }
        private fun point(x: Float, y: Float) = DocPoint(((x - imageRect.left) / imageRect.width()).coerceIn(0f, 1f),
            ((y - imageRect.top) / imageRect.height()).coerceIn(0f, 1f))
        override fun onTouchEvent(event: MotionEvent): Boolean {
            if (!isEnabled || bitmap == null || imageRect.isEmpty) return false
            if (event.actionMasked==MotionEvent.ACTION_DOWN) multiGesture=false
            if (editMode) scaler.onTouchEvent(event)
            if (event.pointerCount>1 || multiGesture) {
                if (!multiGesture) {
                    // A second finger means navigation: remove the incidental first stroke.
                    activeStroke?.let { strokes.remove(it) };activeStroke=null;corner=-1
                }
                multiGesture=true
                if (event.actionMasked==MotionEvent.ACTION_UP || event.actionMasked==MotionEvent.ACTION_CANCEL) {
                    multiGesture=false;parent.requestDisallowInterceptTouchEvent(false)
                }
                invalidate();return true
            }
            if (editMode && reading) {
                when(event.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        parent.requestDisallowInterceptTouchEvent(true)
                        touchX=event.x; touchY=event.y
                    }
                    MotionEvent.ACTION_MOVE -> {
                        panX+=event.x-touchX;panY+=event.y-touchY
                        touchX=event.x;touchY=event.y;invalidate()
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> parent.requestDisallowInterceptTouchEvent(false)
                }
                return true
            }
            val p = point(event.x, event.y)
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    parent.requestDisallowInterceptTouchEvent(true)
                    if (editMode) {
                        if (!imageRect.contains(event.x, event.y)) { parent.requestDisallowInterceptTouchEvent(false); return false }
                        val pressure = if (event.getToolType(0) == MotionEvent.TOOL_TYPE_STYLUS) event.pressure.coerceIn(.4f, 1.8f) else 1f
                        activeStroke = Stroke(inkColor, inkWidth * pressure, mutableListOf(p)).also { strokes.add(it) }
                    } else {
                        corner = quad.indices.minBy { i -> hypot((quad[i].x - p.x) * imageRect.width(), (quad[i].y - p.y) * imageRect.height()) }
                    }
                    invalidate(); return true
                }
                MotionEvent.ACTION_MOVE -> {
                    if (editMode) {
                        val stroke = activeStroke ?: return false
                        for (i in 0 until event.historySize) stroke.points.add(point(event.getHistoricalX(i), event.getHistoricalY(i)))
                        stroke.points.add(p)
                    } else if (corner >= 0) {
                        val next = quad.toMutableList(); next[corner] = p
                        if (DocumentGeometry.isValid(next)) quad = next
                    }
                    invalidate(); return true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (editMode && activeStroke != null) {
                        if (event.actionMasked == MotionEvent.ACTION_UP) { activeStroke?.points?.add(p); persistDraft() }
                        else strokes.remove(activeStroke)
                    }
                    activeStroke = null; corner = -1; parent.requestDisallowInterceptTouchEvent(false)
                    invalidate(); performClick(); return true
                }
            }
            return false
        }
        override fun performClick(): Boolean { super.performClick(); return true }
    }
}
