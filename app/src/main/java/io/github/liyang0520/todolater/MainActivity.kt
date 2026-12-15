@file:Suppress("DEPRECATION")

package io.github.liyang0520.todolater

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.database.sqlite.SQLiteException
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.FrameLayout
import org.json.JSONException
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.nio.ByteBuffer
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

class MainActivity : Activity() {
    private companion object {
        const val EXPORT = 41
        const val IMPORT = 42
        const val LIMIT = 16 * 1024 * 1024
        val SKY = Color.rgb(248, 246, 236)
        val PAPER = Color.rgb(248, 248, 243)
    }

    private lateinit var web: WebView
    private lateinit var store: TodoStore
    private val documents = Executors.newSingleThreadExecutor()
    private var awaitingBack = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        store = TodoStore(applicationContext)
        web = WebView(this).apply {
            setBackgroundColor(PAPER)
            settings.apply {
                javaScriptEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                blockNetworkLoads = true
                defaultTextEncodingName = "UTF-8"
            }
            webViewClient = LocalAssets(assets)
            addJavascriptInterface(Bridge(), "Todo")
        }
        val frame = FrameLayout(this)
        frame.setBackgroundColor(SKY)
        frame.addView(web, FrameLayout.LayoutParams(-1, -1))
        if (Build.VERSION.SDK_INT >= 30) {
            // Give the page a true keyboard-resized viewport, including on edge-to-edge Android 15.
            window.setDecorFitsSystemWindows(false)
            window.statusBarColor = Color.TRANSPARENT
            window.navigationBarColor = Color.TRANSPARENT
            window.isNavigationBarContrastEnforced = false
            val icons = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            frame.post { frame.windowInsetsController?.setSystemBarsAppearance(icons, icons) }
            val foot = View(this).apply { setBackgroundColor(PAPER) }
            frame.addView(foot, FrameLayout.LayoutParams(-1, 0, Gravity.BOTTOM))
            frame.setOnApplyWindowInsetsListener { _, insets ->
                val safe = insets.getInsets(
                    WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or
                        WindowInsets.Type.ime()
                )
                web.layoutParams = (web.layoutParams as FrameLayout.LayoutParams).apply {
                    setMargins(safe.left, safe.top, safe.right, safe.bottom)
                }
                foot.layoutParams = foot.layoutParams.apply {
                    height = insets.getInsets(WindowInsets.Type.navigationBars()).bottom
                }
                WindowInsets.CONSUMED
            }
        } else {
            window.statusBarColor = SKY
            window.navigationBarColor = if (Build.VERSION.SDK_INT >= 26) PAPER else Color.BLACK
            window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or
                (if (Build.VERSION.SDK_INT >= 26) View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR else 0)
        }
        setContentView(frame)
        web.loadUrl(LocalAssets.ORIGIN + "index.html")
    }

    @Suppress("OVERRIDE_DEPRECATION")
    override fun onBackPressed() {
        if (awaitingBack) return
        awaitingBack = true
        web.evaluateJavascript("!!(window.appBack && window.appBack())") { handled ->
            awaitingBack = false
            if (handled != "true" && !isFinishing && !isDestroyed) super.onBackPressed()
        }
    }

    override fun onResume() {
        super.onResume()
        web.evaluateJavascript("window.refreshToday && window.refreshToday()", null)
    }

    override fun onPause() {
        web.evaluateJavascript("window.flushDraft && window.flushDraft()", null)
        super.onPause()
    }

    override fun onDestroy() {
        web.removeJavascriptInterface("Todo")
        (web.parent as? FrameLayout)?.removeView(web)
        web.destroy()
        documents.execute { store.close() }
        documents.shutdown()
        super.onDestroy()
    }

    private inner class Bridge {
        @JavascriptInterface
        fun call(op: String, jsonString: String): String {
            val result = JSONObject()
            try {
                val input = JSONObject(jsonString)
                val data = when (op) {
                    "export", "import" -> {
                        runOnUiThread { pickDocument(op == "export") }
                        JSONObject.NULL
                    }
                    else -> store.execute(op, input)
                }
                result.put("ok", true).put("data", data)
            } catch (e: Exception) {
                val message = when (e) {
                    is SQLiteException -> "读写失败，请检查手机存储空间后重试"
                    is IllegalArgumentException, is JSONException -> "任务内容或格式不正确，请检查后重试"
                    else -> "操作未完成，请重试"
                }
                result.put("ok", false).put("error", message)
            }
            return result.toString()
        }
    }

    private fun pickDocument(exporting: Boolean) {
        val picker = if (exporting) {
            val date = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.ROOT).format(Date())
            Intent(Intent.ACTION_CREATE_DOCUMENT).setType("application/json")
                .putExtra(Intent.EXTRA_TITLE, "小满清单-${date}.json")
        } else {
            // Some Huawei file managers report JSON documents as plain text.
            Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*")
        }
        picker.addCategory(Intent.CATEGORY_OPENABLE)
        try {
            startActivityForResult(picker, if (exporting) EXPORT else IMPORT)
        } catch (_: ActivityNotFoundException) {
            report("未找到系统文件管理器")
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != EXPORT && requestCode != IMPORT) return
        val uri = data?.data
        if (resultCode != RESULT_OK || uri == null) {
            report("已取消")
            return
        }
        if (uri.scheme != "content") {
            report("请选择系统文件管理器中的文件")
            return
        }
        documents.execute {
            try {
                if (requestCode == EXPORT) {
                    val bytes = store.backup()
                    if (bytes.size > LIMIT) throw TooLarge()
                    checkNotNull(contentResolver.openOutputStream(uri, "wt")).use { it.write(bytes) }
                    report("备份已导出")
                } else {
                    val text = checkNotNull(contentResolver.openInputStream(uri)).use { readBackup(it) }
                    val n = store.merge(JSONObject(text.removePrefix("\uFEFF")))
                    report(if (n == 0) "没有需要导入的新任务" else "已导入 ${n} 条任务", n > 0)
                }
            } catch (_: TooLarge) {
                report("备份文件超过 16 MB")
            } catch (_: SQLiteException) {
                report("读写失败，请检查手机存储空间")
            } catch (_: Exception) {
                report(if (requestCode == EXPORT) "导出失败，请重新选择保存位置" else "无法导入，请选择有效的小满清单备份")
            }
        }
    }

    private class TooLarge : Exception()

    private fun readBackup(source: InputStream): String {
        val bytes = ByteArrayOutputStream()
        val buf = ByteArray(8192)
        while (true) {
            val n = source.read(buf)
            if (n < 0) break
            if (bytes.size() + n > LIMIT) throw TooLarge()
            bytes.write(buf, 0, n)
        }
        return Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes.toByteArray())).toString()
    }

    private fun report(message: String, changed: Boolean = false) {
        runOnUiThread {
            if (!isDestroyed && !isFinishing) {
                val quoted = JSONObject.quote(message)
                web.evaluateJavascript("window.backupResult && window.backupResult($quoted, $changed)", null)
            }
        }
    }
}
