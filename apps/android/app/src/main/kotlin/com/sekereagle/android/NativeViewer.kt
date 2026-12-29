package com.sekereagle.android

import androidx.compose.animation.core.animate
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.RotateRight
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch

@Composable
fun NativeViewer(
    state: GalleryState,
    repo: NativeGalleryRepository,
    model: NativeGalleryViewModel,
) {
    val target =
        remember(state.items, state.viewerId) {
            state.items.indexOfFirst { it.id == state.viewerId }
        }
    val pager =
        rememberPagerState(initialPage = target.coerceAtLeast(0)) {
            state.items.size
        }
    LaunchedEffect(state.viewerId) {
        if (target >= 0 && pager.currentPage != target && !pager.isScrollInProgress)
            pager.scrollToPage(target)
    }
    var zoomed by remember { mutableStateOf(false) }
    var chrome by remember { mutableStateOf(true) }
    var deleting by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf(false) }
    var detailsOpen by remember { mutableStateOf(false) }
    var stackOpen by remember { mutableStateOf(false) }
    var tagsOpen by remember { mutableStateOf(false) }
    var shareBusy by remember { mutableStateOf(false) }
    var shareStage by remember { mutableStateOf("正在准备分享…") }
    var shareBytes by remember { mutableLongStateOf(0L) }
    var shareSize by remember { mutableLongStateOf(-1L) }
    var shareFallback by remember { mutableStateOf(false) }
    var shareFallbackReason by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    val context = androidx.compose.ui.platform.LocalContext.current
    val scope = rememberCoroutineScope()
    val shareCancellation = remember(repo) { NativeTransferCancellation() }
    DisposableEffect(shareCancellation) { onDispose { shareCancellation.cancel() } }
    var rotation by remember(pager.currentPage) { mutableFloatStateOf(0f) }
    LaunchedEffect(pager.settledPage) {
        state.items.getOrNull(pager.settledPage)?.let { model.viewerPage(it.id) }
        zoomed = false
        detailsOpen = false
        stackOpen = false
        tagsOpen = false
        shareFallback = false
        shareFallbackReason = ""
        error = null
        if (pager.settledPage >= state.items.size - 4) model.load(true)
    }
    val backdrop = rememberGraphicsLayer()
    var sourceOffset by remember { mutableStateOf(Offset.Zero) }
    val asset = state.items.getOrNull(pager.currentPage) ?: return
    fun startShare(allowOriginal: Boolean) {
        shareBusy = true
        shareFallback = false
        shareFallbackReason = ""
        shareStage = "正在准备分享…"
        shareBytes = 0L
        shareSize = -1L
        scope.launch {
            try {
                shareNativeAsset(
                    context,
                    repo,
                    state.mode,
                    asset,
                    shareCancellation,
                    fallbackOriginal = allowOriginal,
                    onStage = { shareStage = it },
                    onProgress = { bytes, total ->
                        shareBytes = bytes
                        shareSize = total
                    },
                )
            } catch (reason: kotlinx.coroutines.CancellationException) {
                throw reason
            } catch (reason: NativeShareFallbackRequired) {
                shareFallbackReason = reason.message.orEmpty()
                shareFallback = true
            } catch (reason: Exception) {
                error = reason.message ?: "分享失败，请重试"
            } finally {
                shareBusy = false
            }
        }
    }
    if (editing) {
        NativeEditor(
            repo,
            state.mode,
            asset,
            onOpenSaved = {
                editing = false
                model.openSavedAsset(it)
            },
        ) {
            editing = false
            model.refresh()
        }
        return
    }
    var drag by remember(asset.id) { mutableFloatStateOf(0f) }
    val translation by
        animateFloatAsState(drag, if (drag == 0f) spring() else snap(), label = "photo drag")
    BoxWithConstraints(Modifier.fillMaxSize().testTag("native-viewer")) {
        HorizontalPager(
            pager,
            Modifier.fillMaxSize()
                .graphicsLayer {
                    translationY = translation
                    val progress = (translation / size.height).coerceIn(0f, .5f)
                    scaleX = 1f - progress * .36f
                    scaleY = scaleX
                }
                .background(Color.Black)
                .pointerInput(asset.id, zoomed, shareBusy, state.busy) {
                    if (zoomed || shareBusy || state.busy || asset.video) return@pointerInput
                    val threshold = 84.dp.toPx()
                    try {
                        detectVerticalDragGestures(
                            onDragCancel = { drag = 0f },
                            onDragEnd = {
                                val distance = drag
                                drag = 0f
                                if (distance >= threshold) model.back()
                                else if (distance <= -threshold) detailsOpen = true
                            },
                        ) { change, delta ->
                            change.consume()
                            drag = (drag + delta).coerceAtLeast(-threshold * 1.2f)
                        }
                    } finally {
                        drag = 0f
                    }
                }
                .onGloballyPositioned { sourceOffset = it.positionInRoot() }
                .drawWithContent {
                    backdrop.record { this@drawWithContent.drawContent() }
                    drawLayer(backdrop)
                },
            userScrollEnabled = !zoomed && !shareBusy,
            key = { state.items[it].id },
            beyondViewportPageCount = 1,
        ) { page ->
            val entry = state.items[page]
            key(entry.id) {
                if (entry.video && page == pager.currentPage) NativeVideo(entry, repo)
                else
                    ZoomPhoto(
                        entry,
                        repo,
                        state.mode,
                        page == pager.currentPage,
                        if (page == pager.currentPage) rotation else 0f,
                        onTap = { chrome = !chrome },
                        onZoom = { if (page == pager.currentPage) zoomed = it },
                    )
            }
        }
        if (chrome) {
            Row(
                Modifier.align(Alignment.TopCenter)
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 8.dp)
                    .testTag("viewer-top-bar"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                GlassSurface(Modifier.size(48.dp), backdrop, sourceOffset) {
                    RoundAction(Icons.Outlined.ArrowBackIosNew, "返回图库") { model.back() }
                }
                GlassSurface(Modifier.weight(1f), backdrop, sourceOffset) {
                    Column(
                        Modifier.fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .clickable {
                                if (asset.stackId != null) stackOpen = true else detailsOpen = true
                            }
                            .padding(horizontal = 10.dp, vertical = 5.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center,
                    ) {
                        Text(
                            asset.date,
                            fontSize = 15.sp,
                            lineHeight = 19.sp,
                            fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold,
                            maxLines = 1,
                        )
                        val subtitle =
                            listOfNotNull(
                                asset.time.takeIf { it.isNotBlank() },
                                asset.city,
                                if (asset.edited) "已编辑" else null,
                                if (asset.stackId != null) "同组 ${asset.stackAssetIds.size} 张"
                                else null,
                            )
                        if (subtitle.isNotEmpty())
                            Text(
                                subtitle.joinToString(" · "),
                                fontSize = 12.sp,
                                lineHeight = 16.sp,
                                maxLines = 1,
                                overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                            )
                    }
                }
                GlassSurface(Modifier.height(48.dp), backdrop, sourceOffset) {
                    Row {
                        IconButton({ detailsOpen = true }) { Icon(Icons.Outlined.Info, "照片信息") }
                        if (!asset.video)
                            IconButton({ rotation = (rotation + 90) % 360 }) {
                                Icon(Icons.AutoMirrored.Outlined.RotateRight, "旋转照片")
                            }
                    }
                }
            }
            if (!state.trash) {
                val enabled = !state.busy && !shareBusy
                Row(
                    Modifier.align(Alignment.BottomCenter)
                        .padding(horizontal = 12.dp, vertical = 14.dp)
                        .widthIn(max = 390.dp)
                        .fillMaxWidth()
                        .testTag("viewer-tools"),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    GlassSurface(Modifier.weight(1f).height(56.dp), backdrop, sourceOffset) {
                        Row(Modifier.fillMaxSize().padding(4.dp)) {
                            ViewerTool(Icons.Outlined.Share, "分享", enabled, Modifier.weight(1f)) {
                                startShare(false)
                            }
                            ViewerTool(
                                if (asset.favorite) Icons.Outlined.Favorite
                                else Icons.Outlined.FavoriteBorder,
                                if (asset.favorite) "取消收藏" else "收藏",
                                enabled,
                                Modifier.weight(1f),
                                tint = if (asset.favorite) Color(0xFFFF6582) else Color.White,
                                caption = if (asset.favorite) "已收藏" else "收藏",
                            ) {
                                model.toggleFavorite(asset.id)
                            }
                            if (!asset.video)
                                ViewerTool(
                                    Icons.Outlined.Tune,
                                    "编辑",
                                    enabled,
                                    Modifier.weight(1f),
                                ) {
                                    editing = true
                                }
                            ViewerTool(
                                Icons.Outlined.Download,
                                "下载",
                                enabled,
                                Modifier.weight(1f),
                            ) {
                                model.downloadAssets(listOf(asset))
                            }
                        }
                    }
                    GlassSurface(Modifier.size(56.dp), backdrop, sourceOffset) {
                        IconButton({ deleting = true }, Modifier.fillMaxSize(), enabled = enabled) {
                            Icon(Icons.Outlined.DeleteOutline, "删除")
                        }
                    }
                }
            } else {
                GlassSurface(
                    Modifier.align(Alignment.BottomCenter)
                        .padding(bottom = 12.dp)
                        .width(minOf(maxWidth * 0.86f, 360.dp))
                        .height(54.dp)
                        .testTag("viewer-tools"),
                    backdrop,
                    sourceOffset,
                ) {
                    Row(
                        Modifier.fillMaxSize().padding(horizontal = 4.dp, vertical = 3.dp),
                        horizontalArrangement = Arrangement.Center,
                    ) {
                        ViewerTool(Icons.Outlined.Restore, "恢复", !state.busy && !shareBusy) {
                            model.startSelection(asset.id)
                            model.changeSelection("restore")
                        }
                    }
                }
            }
        }
        if (shareBusy)
            Surface(Modifier.align(Alignment.Center), color = Color(0xEE18181A)) {
                Column(
                    Modifier.padding(20.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(Modifier.size(22.dp))
                        Spacer(Modifier.width(12.dp))
                        Text(shareStage)
                    }
                    if (shareSize > 0) {
                        Spacer(Modifier.height(12.dp))
                        LinearProgressIndicator(
                            progress = {
                                (shareBytes.toDouble() / shareSize).toFloat().coerceIn(0f, 1f)
                            },
                            modifier = Modifier.width(220.dp),
                        )
                    }
                }
            }
    }
    if (detailsOpen)
        NativeAssetDetailSheet(
            asset = asset,
            model = model,
            onDismiss = { detailsOpen = false },
            onOpenStack = {
                detailsOpen = false
                stackOpen = true
            },
            onEditTags = {
                detailsOpen = false
                tagsOpen = true
            },
            busy = state.busy,
        )
    if (tagsOpen)
        NativeAssetTagsSheet(
            asset = asset,
            mode = state.mode,
            repo = repo,
            model = model,
            onDismiss = { tagsOpen = false },
        )
    if (stackOpen && asset.stackId != null)
        NativeStackSheet(
            asset = asset,
            items = state.items,
            busy = state.busy || state.loading,
            message = state.message,
            onSetCover = { model.setStackCover(asset.stackId, it) },
            mode = state.mode,
            repo = repo,
            onSelect = {
                stackOpen = false
                model.openStackAsset(it)
            },
            onDismiss = { stackOpen = false },
        )
    if (shareFallback)
        AlertDialog(
            onDismissRequest = { shareFallback = false },
            title = { Text(if (asset.video) "兼容视频准备失败" else "分享图生成失败") },
            text = {
                Text(
                    (if (asset.video) "没有自动发送原视频。要改发原文件吗？" else "没有自动发送可能带位置信息的原图。要改发原图吗？") +
                        (if (shareFallbackReason.isEmpty()) "" else "\n\n原因：$shareFallbackReason")
                )
            },
            dismissButton = {
                TextButton({ shareFallback = false }) { Text("取消") }
            },
            confirmButton = {
                TextButton({ startShare(true) }) { Text("改发原图") }
            },
        )
    if (deleting)
        AlertDialog(
            onDismissRequest = { deleting = false },
            title = { Text("移入回收站？") },
            text = { Text("可以在最近删除中恢复此项目。") },
            dismissButton = { TextButton({ deleting = false }) { Text("取消") } },
            confirmButton = {
                TextButton({
                    deleting = false
                    model.startSelection(asset.id)
                    model.changeSelection("trash")
                }) {
                    Text("移入回收站")
                }
            },
        )
    error?.let { message ->
        AlertDialog(
            onDismissRequest = { error = null },
            title = { Text("分享未完成") },
            text = { Text(message) },
            confirmButton = { TextButton({ error = null }) { Text("完成") } },
        )
    }
}

@Composable
private fun ViewerTool(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    label: String,
    enabled: Boolean,
    modifier: Modifier = Modifier,
    tint: Color = Color.White,
    caption: String = label,
    action: () -> Unit,
) {
    TextButton(
        onClick = action,
        enabled = enabled,
        modifier = modifier.height(48.dp).widthIn(min = 0.dp),
        contentPadding = PaddingValues(0.dp),
        colors = ButtonDefaults.textButtonColors(contentColor = tint),
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(icon, label, Modifier.size(22.dp))
            Text(caption, fontSize = 11.sp, lineHeight = 14.sp, maxLines = 1)
        }
    }
}

@Composable
internal fun ZoomPhoto(
    asset: NativeAsset,
    repo: NativeGalleryRepository,
    mode: GalleryMode,
    active: Boolean,
    rotation: Float,
    onTap: () -> Unit,
    onZoom: (Boolean) -> Unit,
) {
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    var size by remember { mutableStateOf(IntSize.Zero) }
    val scope = rememberCoroutineScope()
    val context = androidx.compose.ui.platform.LocalContext.current
    var original by
        remember(repo, asset.id, asset.revision) { mutableStateOf<android.graphics.Bitmap?>(null) }
    var originalError by remember { mutableStateOf<String?>(null) }
    var originalLoading by remember { mutableStateOf(false) }
    var retry by remember { mutableIntStateOf(0) }
    var requested by remember(asset.id, asset.revision, active) { mutableStateOf(false) }
    val demand = active && (requested || scale > 1.01f)
    val cancellation =
        remember(demand, repo, asset.id, asset.revision, retry) { NativeTransferCancellation() }
    DisposableEffect(cancellation) { onDispose { cancellation.cancel() } }
    LaunchedEffect(cancellation) {
        originalError = null
        if (!demand) {
            original = null
            originalLoading = false
            return@LaunchedEffect
        }
        originalLoading = true
        try {
            val bitmap =
                kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                    val detail = repo.detailImage(context, mode, asset, cancellation)
                    try {
                        decodeViewerOriginal(detail.file)
                    } catch (reason: Exception) {
                        if (detail.persistent) detail.file.delete()
                        throw reason
                    } finally {
                        detail.close()
                    }
                }
            cancellation.check()
            original = bitmap
        } catch (reason: kotlinx.coroutines.CancellationException) {
            throw reason
        } catch (reason: Exception) {
            if (!cancellation.cancelled) originalError = reason.message ?: "高清图读取失败"
        } finally {
            originalLoading = false
        }
    }
    fun clamp(value: Offset, zoom: Float): Offset {
        val width = asset.width.toFloat().coerceAtLeast(1f)
        val height = asset.height.toFloat().coerceAtLeast(1f)
        val sideways = rotation % 180 != 0f
        val fit =
            minOf(
                size.width / (if (sideways) height else width),
                size.height / (if (sideways) width else height),
            )
        val limitX =
            ((if (sideways) height else width) * fit * zoom - size.width).coerceAtLeast(0f) / 2
        val limitY =
            ((if (sideways) width else height) * fit * zoom - size.height).coerceAtLeast(0f) / 2
        return Offset(value.x.coerceIn(-limitX, limitX), value.y.coerceIn(-limitY, limitY))
    }
    LaunchedEffect(rotation) {
        scale = 1f
        offset = Offset.Zero
        onZoom(false)
    }
    val transform = rememberTransformableState { zoom, pan, _ ->
        val next = (scale * zoom).coerceIn(1f, 6f)
        offset = clamp(offset * (next / scale) + pan, next)
        scale = next
        onZoom(scale > 1.01f)
    }
    Box(
        Modifier.fillMaxSize()
            .clipToBounds()
            .onSizeChanged { size = it }
            .semantics { stateDescription = "zoom:${"%.1f".format(java.util.Locale.ROOT,scale)}" }
            .testTag("viewer-photo:${asset.id}")
            .transformable(transform, canPan = { scale > 1.01f })
            .pointerInput(asset.id, rotation) {
                detectTapGestures(
                    onTap = { onTap() },
                    onDoubleTap = { point ->
                        val start = scale
                        val target = if (scale > 1.01f) 1f else 2.5f
                        val delta = Offset(size.width / 2f, size.height / 2f) - point
                        scope.launch {
                            animate(start, target, animationSpec = tween(180)) { value, _ ->
                                scale = value
                                offset = clamp(delta * (value - 1), value)
                                onZoom(value > 1.01f)
                            }
                        }
                    },
                )
            },
        contentAlignment = Alignment.Center,
    ) {
        val imageModifier =
            Modifier.fillMaxSize().graphicsLayer {
                val fit = rotationFit(asset.width, asset.height, size.width, size.height, rotation)
                scaleX = scale * fit
                scaleY = scale * fit
                translationX = offset.x
                translationY = offset.y
                rotationZ = rotation
            }
        val bitmap = original
        if (bitmap != null)
            androidx.compose.foundation.Image(
                bitmap.asImageBitmap(),
                asset.name,
                imageModifier,
                contentScale = androidx.compose.ui.layout.ContentScale.Fit,
            )
        else if (asset.preview == null) {
            if (!demand)
                Column(
                    Modifier.align(Alignment.Center).padding(top = 64.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text("暂无预览", color = NativeMuted)
                    TextButton({ requested = true }) { Text("查看高清图") }
                }
        } else
            NativeImage(
                repo,
                asset.preview,
                true,
                asset.name,
                imageModifier,
                cacheVersion = asset.cacheVersion,
                placeholder = remember(repo, asset) { repo.warmThumbnail(asset) },
            )
        if (demand) {
            if (originalLoading)
                Text(
                    "正在加载高清图…",
                    Modifier.align(Alignment.BottomCenter).padding(bottom = 96.dp),
                    color = Color.White,
                    fontSize = 12.sp,
                )
            originalError?.let { message ->
                TextButton({ retry++ }, Modifier.align(Alignment.Center)) { Text("$message · 重试") }
            }
        }
    }
}
