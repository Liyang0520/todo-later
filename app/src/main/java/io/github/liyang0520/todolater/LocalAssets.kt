package io.github.liyang0520.todolater

import android.content.res.AssetManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.ByteArrayInputStream
import java.io.IOException

internal class LocalAssets(private val assets: AssetManager) : WebViewClient() {
    companion object {
        const val ORIGIN = "https://appassets.androidplatform.net/"
        private const val POLICY = "default-src 'none'; script-src 'self'; " +
            "style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; " +
            "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    }

    // Only the initial, application-initiated load is allowed to navigate this WebView.
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
        val uri = request.url
        if (request.method != "GET" || !uri.toString().startsWith(ORIGIN)) return denied()
        val file = uri.path?.removePrefix("/") ?: return denied()
        if (file.contains('\\') || file.contains('\u0000') ||
            file.split('/').any { it.isBlank() || it == ".." || it == "." }
        ) return denied()
        val mime = when (file.substringAfterLast('.').lowercase()) {
            "html" -> "text/html"
            "js" -> "text/javascript"
            "css" -> "text/css"
            "svg" -> "image/svg+xml"
            "webp" -> "image/webp"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "woff" -> "font/woff"
            "woff2" -> "font/woff2"
            "ttf" -> "font/ttf"
            "otf" -> "font/otf"
            else -> return denied()
        }
        return try {
            val encoding = if (mime.startsWith("text/") || mime == "image/svg+xml") "UTF-8" else null
            WebResourceResponse(
                mime, encoding, 200, "OK", mapOf(
                    "Content-Security-Policy" to POLICY,
                    "X-Content-Type-Options" to "nosniff",
                    "Cache-Control" to "no-store"
                ), assets.open(file)
            )
        } catch (_: IOException) {
            denied()
        }
    }

    private fun denied() = WebResourceResponse(
        "text/plain", "UTF-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(byteArrayOf())
    )
}
