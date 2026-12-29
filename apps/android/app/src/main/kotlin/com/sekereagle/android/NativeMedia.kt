package com.sekereagle.android

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.graphics.*
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException

@Composable
fun NativeImage(
    repo: NativeGalleryRepository,
    path: String?,
    full: Boolean,
    name: String,
    modifier: Modifier = Modifier,
    scale: ContentScale = ContentScale.Fit,
    cacheVersion: String? = null,
    active: Boolean = true,
    reloadKey: Int = 0,
    placeholder: android.graphics.Bitmap? = null,
) {
    val version = cacheVersion ?: repo.imageVersion(path)
    var retry by remember(path, version) { mutableIntStateOf(0) }
    var image by
        remember(repo, path, full, version) { mutableStateOf<android.graphics.Bitmap?>(null) }
    var error by remember(repo, path, version) { mutableStateOf(false) }
    val cancellation =
        remember(repo, path, version, active, full, retry, reloadKey) {
            NativeTransferCancellation()
        }
    DisposableEffect(cancellation) { onDispose { cancellation.cancel() } }
    LaunchedEffect(repo, path, full, version, retry, active, reloadKey) {
        if (!active) {
            cancellation.cancel()
            return@LaunchedEffect
        }
        // A reload retries failed images but must not flash images that already loaded.
        if (image != null) return@LaunchedEffect
        error = false
        if (path != null)
            try {
                image = repo.image(path, full, version, cancellation)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                error = true
            }
    }
    Box(modifier, contentAlignment = Alignment.Center) {
        // Show a version-matched memory hit in this frame. The normal loader still
        // owns cancellation, authorization, usage statistics and disk recency.
        val current = image ?: if (error) null else {
            val warm = if (active) remember(repo, path, full, version, reloadKey) {
                repo.warmImage(path, full, version)
            } else null
            warm ?: placeholder
        }
        if (current != null)
            Image(current.asImageBitmap(), name, Modifier.fillMaxSize(), contentScale = scale)
        else if (full && error) TextButton({ retry++ }) { Text("加载失败 · 点击重试") }
        else if (full && path != null)
            CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp)
        else if (path == null || error)
            Icon(
                Icons.Outlined.ImageNotSupported,
                "预览暂不可用",
                Modifier.size(24.dp),
                tint = NativeMuted,
            )
    }
}
