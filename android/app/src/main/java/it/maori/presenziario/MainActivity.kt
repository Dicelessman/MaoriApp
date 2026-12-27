package it.maori.presenziario

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.CookieManager
import android.webkit.DownloadListener
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout

class MainActivity : ComponentActivity() {

    companion object {
        const val DEFAULT_BASE_URL = "https://maoriapp.vercel.app"
        const val PREFS_NAME = "maori_app_prefs"
        const val KEY_BASE_URL = "base_url"
    }

    private var webView: WebView? = null
    private var swipeRefreshLayout: SwipeRefreshLayout? = null
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingAudioRequest: PermissionRequest? = null

    private var isLoading by mutableStateOf(true)
    private var loadProgress by mutableIntStateOf(0)
    private var offlineError by mutableStateOf<String?>(null)

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val uris = if (result.resultCode == RESULT_OK) {
                WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
            } else {
                null
            }
            filePathCallback?.onReceiveValue(uris)
            filePathCallback = null
        }

    private val audioPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            val req = pendingAudioRequest
            pendingAudioRequest = null
            if (req != null) {
                if (granted) req.grant(req.resources) else req.deny()
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val baseUrl = getConfiguredBaseUrl()
        val initialPath = intent?.getStringExtra("target_path").orEmpty()
        val initialUrl = buildUrl(baseUrl, initialPath)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val wv = webView
                if (wv != null && wv.canGoBack()) {
                    wv.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        setContent {
            MaterialTheme {
                Surface(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color(0xFF15803D))
                        .systemBarsPadding(),
                    color = Color.White
                ) {
                    Box(modifier = Modifier.fillMaxSize()) {
                        AndroidView(
                            modifier = Modifier.fillMaxSize(),
                            factory = { ctx -> createSwipeWebView(ctx, initialUrl) }
                        )

                        if (isLoading && offlineError == null) {
                            LinearProgressIndicator(
                                progress = { (loadProgress.coerceIn(5, 100)) / 100f },
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(3.dp)
                                    .align(Alignment.TopCenter),
                                color = Color(0xFF16A34A),
                                trackColor = Color(0x3316A34A)
                            )
                        }

                        if (offlineError != null) {
                            OfflineOverlay(
                                message = offlineError ?: "Connessione assente.",
                                onRetry = {
                                    offlineError = null
                                    webView?.reload() ?: return@OfflineOverlay
                                }
                            )
                        }
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val path = intent.getStringExtra("target_path").orEmpty()
        if (path.isNotBlank()) {
            offlineError = null
            webView?.loadUrl(buildUrl(getConfiguredBaseUrl(), path))
        }
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
    }

    override fun onDestroy() {
        webView?.destroy()
        webView = null
        super.onDestroy()
    }

    private fun getConfiguredBaseUrl(): String {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val saved = prefs.getString(KEY_BASE_URL, DEFAULT_BASE_URL).orEmpty().trim()
        return saved.ifBlank { DEFAULT_BASE_URL }.trimEnd('/')
    }

    private fun buildUrl(baseUrl: String, path: String): String {
        if (path.isBlank()) return "$baseUrl/"
        val trimmed = path.trim()
        if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
            val parsed = Uri.parse(trimmed)
            val appHost = Uri.parse(baseUrl).host?.lowercase()
            return if (parsed.host?.lowercase() == appHost) trimmed else "$baseUrl/"
        }
        if (trimmed.startsWith("//") || trimmed.contains("\\")) {
            return "$baseUrl/"
        }
        return baseUrl + (if (trimmed.startsWith("/")) trimmed else "/$trimmed")
    }

    private fun isAppHost(uri: Uri?): Boolean {
        val host = uri?.host?.lowercase() ?: return false
        val appHost = Uri.parse(getConfiguredBaseUrl()).host?.lowercase() ?: return false
        return host == appHost ||
            host.endsWith(".firebaseapp.com") ||
            host.endsWith(".googleapis.com")
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createSwipeWebView(context: Context, initialUrl: String): SwipeRefreshLayout {
        val swipe = SwipeRefreshLayout(context).apply {
            setColorSchemeColors(android.graphics.Color.parseColor("#16A34A"))
        }

        val wv = WebView(context).apply {
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                cacheMode = WebSettings.LOAD_DEFAULT
                mediaPlaybackRequiresUserGesture = false
                allowFileAccess = false
                allowContentAccess = true
                loadWithOverviewMode = true
                useWideViewPort = true
                setSupportZoom(false)
                builtInZoomControls = false
                displayZoomControls = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            }

            val cookieManager = CookieManager.getInstance()
            cookieManager.setAcceptCookie(true)
            cookieManager.setAcceptThirdPartyCookies(this, true)

            webViewClient = object : WebViewClient() {
                override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                    isLoading = true
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    isLoading = false
                    swipe.isRefreshing = false
                    CookieManager.getInstance().flush()
                }

                override fun onReceivedError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    error: WebResourceError?
                ) {
                    if (request?.isForMainFrame == true) {
                        isLoading = false
                        swipe.isRefreshing = false
                        offlineError = "Impossibile caricare MaoriApp.\nControlla la connessione e riprova."
                    }
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val uri = request?.url ?: return false
                    val scheme = uri.scheme?.lowercase().orEmpty()

                    // Link di sistema: Telefono, Email, SMS, WhatsApp, Maps
                    if (scheme in listOf("tel", "mailto", "sms", "geo", "whatsapp")) {
                        openExternalUri(uri)
                        return true
                    }

                    // Link web esterni (es. wa.me, Google Maps, portale CNGEI)
                    if ((scheme == "http" || scheme == "https") && !isAppHost(uri)) {
                        openExternalUri(uri)
                        return true
                    }

                    return false
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onProgressChanged(view: WebView?, newProgress: Int) {
                    loadProgress = newProgress
                    if (newProgress >= 100) {
                        isLoading = false
                        swipe.isRefreshing = false
                    }
                }

                override fun onShowFileChooser(
                    webView: WebView?,
                    callback: ValueCallback<Array<Uri>>?,
                    params: FileChooserParams?
                ): Boolean {
                    filePathCallback?.onReceiveValue(null)
                    filePathCallback = callback
                    return try {
                        val intent = params?.createIntent() ?: return false
                        fileChooserLauncher.launch(intent)
                        true
                    } catch (_: Exception) {
                        filePathCallback = null
                        false
                    }
                }

                override fun onPermissionRequest(request: PermissionRequest?) {
                    val req = request ?: return
                    val originUri = req.origin
                    if (!isAppHost(originUri)) {
                        req.deny()
                        return
                    }
                    val needsAudio = req.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                    if (needsAudio) {
                        val hasPerm = ContextCompat.checkSelfPermission(
                            this@MainActivity,
                            Manifest.permission.RECORD_AUDIO
                        ) == PackageManager.PERMISSION_GRANTED
                        if (hasPerm) {
                            req.grant(req.resources)
                        } else {
                            pendingAudioRequest = req
                            audioPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                        }
                    } else {
                        req.deny()
                    }
                }
            }

            addJavascriptInterface(object {
                @JavascriptInterface
                fun saveBase64File(base64Data: String, fileName: String?, mimeType: String?) {
                    runOnUiThread {
                        if (isAppHost(Uri.parse(this@apply.url ?: ""))) {
                            saveExportedBase64(base64Data, fileName, mimeType)
                        }
                    }
                }
            }, "MaoriDownloadBridge")

            setDownloadListener(DownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    try {
                        val request = DownloadManager.Request(Uri.parse(url)).apply {
                            setMimeType(mimeType)
                            addRequestHeader("User-Agent", userAgent)
                            setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                            val fileName = URLUtil.guessFileName(url, contentDisposition, mimeType)
                            setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
                        }
                        val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                        dm.enqueue(request)
                        Toast.makeText(this@MainActivity, "Download avviato…", Toast.LENGTH_SHORT).show()
                    } catch (_: Exception) {
                        openExternalUri(Uri.parse(url))
                    }
                } else if (url.startsWith("data:")) {
                    val fileName = URLUtil.guessFileName("export", contentDisposition, mimeType)
                    saveExportedDataUrl(url, fileName, mimeType)
                } else if (url.startsWith("blob:") && isAppHost(Uri.parse(this.url ?: ""))) {
                    val fileNameLiteral = JSONObject.quote(URLUtil.guessFileName("export", contentDisposition, mimeType))
                    val safeMimeLiteral = JSONObject.quote(mimeType ?: "application/octet-stream")
                    val safeBlobLiteral = JSONObject.quote(url)
                    val js = """
                        (function() {
                            fetch($safeBlobLiteral)
                              .then(function(r) { return r.blob(); })
                              .then(function(b) {
                                var reader = new FileReader();
                                reader.onloadend = function() {
                                  if (window.MaoriDownloadBridge && typeof reader.result === 'string') {
                                    window.MaoriDownloadBridge.saveBase64File(reader.result, $fileNameLiteral, $safeMimeLiteral);
                                  }
                                };
                                reader.readAsDataURL(b);
                              })
                              .catch(function() {});
                        })();
                    """.trimIndent()
                    evaluateJavascript(js, null)
                } else {
                    Toast.makeText(
                        this@MainActivity,
                        "Per esportare questo file usa Condividi o il browser.",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            })

            loadUrl(initialUrl)
        }

        swipe.setOnRefreshListener {
            offlineError = null
            wv.clearCache(true)
            wv.evaluateJavascript(
                "(function(){try{if(navigator.serviceWorker){navigator.serviceWorker.getRegistrations().then(function(rs){rs.forEach(function(r){r.update();});});}}catch(e){}})();",
                null
            )
            wv.reload()
        }
        // Evita refresh accidentali quando si scrolla dentro tabelle/pagine
        swipe.setOnChildScrollUpCallback { _, _ -> wv.scrollY > 0 }
        swipe.addView(wv)

        webView = wv
        swipeRefreshLayout = swipe
        return swipe
    }

    private fun saveExportedDataUrl(dataUrl: String, fileName: String?, fallbackMime: String?) {
        saveExportedBase64(dataUrl, fileName, fallbackMime)
    }

    private fun saveExportedBase64(rawData: String, fileName: String?, fallbackMime: String?) {
        try {
            val commaIdx = rawData.indexOf(',')
            val header = if (commaIdx >= 0) rawData.substring(0, commaIdx) else ""
            val payload = if (commaIdx >= 0) rawData.substring(commaIdx + 1) else rawData
            if (payload.length > 14 * 1024 * 1024) {
                Toast.makeText(this, "File troppo grande per l'esportazione locale.", Toast.LENGTH_SHORT).show()
                return
            }
            val bytes = if (header.contains(";base64", ignoreCase = true) || commaIdx < 0) {
                Base64.decode(payload, Base64.DEFAULT)
            } else {
                Uri.decode(payload).toByteArray(Charsets.UTF_8)
            }
            val mimeFromHeader = Regex("data:([^;]+)").find(header)?.groupValues?.getOrNull(1)
            val safeMime = (mimeFromHeader ?: fallbackMime ?: "application/octet-stream").trim()
            val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(safeMime)
            val cleanedName = (fileName ?: "maori-export")
                .replace(Regex("[^A-Za-z0-9._-]"), "_")
                .trimStart('.')
                .ifBlank { "maori-export" }
            val finalName = if (cleanedName.contains('.') || ext.isNullOrBlank()) cleanedName else "$cleanedName.$ext"

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, finalName)
                    put(MediaStore.Downloads.MIME_TYPE, safeMime)
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                }
                val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                if (uri != null) {
                    contentResolver.openOutputStream(uri)?.use { out -> out.write(bytes) }
                }
            } else {
                val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                if (!dir.exists()) dir.mkdirs()
                FileOutputStream(File(dir, finalName)).use { out -> out.write(bytes) }
            }
            Toast.makeText(this, "File salvato in Download: $finalName", Toast.LENGTH_SHORT).show()
        } catch (_: Exception) {
            Toast.makeText(this, "Impossibile salvare il file esportato.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun openExternalUri(uri: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, "Nessuna app disponibile per aprire questo link.", Toast.LENGTH_SHORT).show()
        }
    }
}

@androidx.compose.runtime.Composable
private fun OfflineOverlay(message: String, onRetry: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xFFF8FAFC))
            .padding(28.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Text(
            text = "MaoriApp",
            fontSize = 24.sp,
            fontWeight = FontWeight.Bold,
            color = Color(0xFF15803D)
        )
        Spacer(modifier = Modifier.height(10.dp))
        Text(
            text = message,
            fontSize = 15.sp,
            color = Color(0xFF475569),
            textAlign = TextAlign.Center
        )
        Spacer(modifier = Modifier.height(20.dp))
        Button(
            onClick = onRetry,
            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF16A34A))
        ) {
            Text("Riprova")
        }
    }
}
