package io.upnext.mobile

import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.WindowCompat
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Minimal standalone Android shell for UpNext.
 *
 * Boots the embedded Python/Flask backend on 127.0.0.1 via Chaquopy (storing local
 * SQLite libraries inside filesDir/data) and hosts the responsive UpNext WebView
 * with native file uploads, Downloads saving, external browser intents, and Back navigation.
 */
class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private lateinit var loadingSpinner: ProgressBar
    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private val ioExecutor = Executors.newSingleThreadExecutor()
    private val downloadExecutor = Executors.newSingleThreadExecutor()

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = fileUploadCallback
        fileUploadCallback = null
        if (callback == null) return@registerForActivityResult

        val data = result.data
        val uris: Array<Uri>? = when {
            result.resultCode != RESULT_OK || data == null -> null
            data.clipData != null -> {
                val count = data.clipData!!.itemCount
                Array(count) { idx -> data.clipData!!.getItemAt(idx).uri }
            }
            data.data != null -> arrayOf(data.data!!)
            else -> null
        }
        callback.onReceiveValue(uris)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.setFlags(
            WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
            WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED
        )
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.parseColor("#09090B")
        @Suppress("DEPRECATION")
        window.navigationBarColor = Color.parseColor("#09090B")
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#09090B"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#09090B"))
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            visibility = View.INVISIBLE
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        loadingSpinner = ProgressBar(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER
            )
        }

        root.addView(webView)
        root.addView(loadingSpinner)
        setContentView(root)

        configureWebView()
        registerBackNavigation()
        startEmbeddedBackend()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        CookieManager.getInstance().setAcceptCookie(true)
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            textZoom = 100
            mediaPlaybackRequiresUserGesture = false
            offscreenPreRaster = true
            cacheMode = WebSettings.LOAD_DEFAULT
        }

        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                loadingSpinner.visibility = View.GONE
                webView.visibility = View.VISIBLE
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame == true) {
                    loadingSpinner.visibility = View.GONE
                    webView.visibility = View.VISIBLE
                    Toast.makeText(
                        applicationContext,
                        "Unable to load UpNext: ${error?.description ?: "Connection error"}",
                        Toast.LENGTH_LONG
                    ).show()
                }
            }

            override fun onRenderProcessGone(
                view: WebView?,
                detail: RenderProcessGoneDetail?
            ): Boolean {
                Toast.makeText(
                    applicationContext,
                    "Display process restarted; reloading UpNext...",
                    Toast.LENGTH_SHORT
                ).show()
                recreate()
                return true
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val targetUri = request?.url ?: return false
                val host = targetUri.host?.lowercase() ?: ""
                if (host == "127.0.0.1" || host == "localhost") {
                    return false
                }
                if (targetUri.scheme == "http" || targetUri.scheme == "https") {
                    runCatching {
                        startActivity(Intent(Intent.ACTION_VIEW, targetUri))
                    }
                    return true
                }
                return false
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                fileUploadCallback?.onReceiveValue(null)
                fileUploadCallback = filePathCallback

                val intent = try {
                    fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                    }
                } catch (_: Exception) {
                    Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                    }
                }

                return try {
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: Exception) {
                    fileUploadCallback?.onReceiveValue(null)
                    fileUploadCallback = null
                    false
                }
            }
        }

        webView.setDownloadListener { url, _, contentDisposition, mimeType, _ ->
            downloadExportToDevice(url, contentDisposition, mimeType)
        }
    }

    private fun registerBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.visibility != View.VISIBLE) {
                    finish()
                    return
                }
                webView.evaluateJavascript(
                    "Boolean(window.upnextHandleBack && window.upnextHandleBack())"
                ) { result ->
                    if (result != "true") {
                        if (webView.canGoBack()) {
                            webView.goBack()
                        } else {
                            finish()
                        }
                    }
                }
            }
        })
    }

    private fun startEmbeddedBackend() {
        val dataDir = File(filesDir, "data").absolutePath
        ioExecutor.execute {
            try {
                if (!Python.isStarted()) {
                    Python.start(AndroidPlatform(applicationContext))
                }
                val py = Python.getInstance()
                val serverModule = py.getModule("android_server")
                val appUrl = serverModule.callAttr("start_server", dataDir).toString()
                runOnUiThread {
                    if (!isFinishing && !isDestroyed) {
                        webView.loadUrl(appUrl)
                    }
                }
            } catch (exc: Exception) {
                runOnUiThread {
                    if (!isFinishing && !isDestroyed) {
                        loadingSpinner.visibility = View.GONE
                        Toast.makeText(
                            this,
                            "Failed to start UpNext engine: ${exc.message}",
                            Toast.LENGTH_LONG
                        ).show()
                    }
                }
            }
        }
    }

    private fun downloadExportToDevice(
        url: String,
        contentDisposition: String?,
        mimeType: String?
    ) {
        val parsedUri = Uri.parse(url)
        val scheme = parsedUri.scheme?.lowercase() ?: ""
        val host = parsedUri.host?.lowercase() ?: ""
        if (scheme != "http" && scheme != "https") {
            Toast.makeText(
                this,
                "In-memory download URL ($scheme:) is not supported directly; use an HTTP export.",
                Toast.LENGTH_LONG
            ).show()
            return
        }
        if (host != "127.0.0.1" && host != "localhost") {
            Toast.makeText(
                this,
                "Blocked download from non-local host: $host",
                Toast.LENGTH_LONG
            ).show()
            return
        }

        val resolvedMime = mimeType?.ifBlank { null } ?: "application/octet-stream"
        val filename = URLUtil.guessFileName(url, contentDisposition, resolvedMime)
        Toast.makeText(this, "Saving $filename...", Toast.LENGTH_SHORT).show()

        downloadExecutor.execute {
            var conn: HttpURLConnection? = null
            var insertedUri: Uri? = null
            try {
                conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 10000
                    readTimeout = 30000
                    instanceFollowRedirects = false
                }
                val code = conn.responseCode
                if (code !in 200..299) {
                    throw IllegalStateException("HTTP $code")
                }
                conn.inputStream.use { input ->
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        val values = ContentValues().apply {
                            put(MediaStore.Downloads.DISPLAY_NAME, filename)
                            put(MediaStore.Downloads.MIME_TYPE, resolvedMime)
                            put(
                                MediaStore.Downloads.RELATIVE_PATH,
                                Environment.DIRECTORY_DOWNLOADS
                            )
                        }
                        val uri = contentResolver.insert(
                            MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                            values
                        ) ?: throw IllegalStateException("Could not create Download entry")
                        insertedUri = uri
                        val output = contentResolver.openOutputStream(uri)
                            ?: throw IllegalStateException("Could not open Download stream")
                        output.use { stream -> input.copyTo(stream) }
                    } else {
                        val dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: filesDir
                        val outFile = File(dir, filename)
                        FileOutputStream(outFile).use { output ->
                            input.copyTo(output)
                        }
                    }
                }
                runOnUiThread {
                    Toast.makeText(
                        applicationContext,
                        "Saved $filename to Downloads",
                        Toast.LENGTH_LONG
                    ).show()
                }
            } catch (exc: Exception) {
                insertedUri?.let { uri ->
                    runCatching { contentResolver.delete(uri, null, null) }
                }
                runOnUiThread {
                    Toast.makeText(
                        applicationContext,
                        "Download failed: ${exc.message}",
                        Toast.LENGTH_LONG
                    ).show()
                }
            } finally {
                conn?.disconnect()
            }
        }
    }

    override fun onDestroy() {
        ioExecutor.shutdownNow()
        downloadExecutor.shutdownNow()
        webView.destroy()
        super.onDestroy()
    }
}
