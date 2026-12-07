package com.sekereagle.android

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import com.sekereagle.android.core.NativeDownloadPolicy
import com.sekereagle.android.core.NativeGalleryPolicy
import java.io.IOException

/** Pending MediaStore rows prevent incomplete originals from appearing as completed downloads. */
class NativeDownloadStore(context: Context) {
    private val resolver = context.applicationContext.contentResolver

    private data class Target(val collection: Uri, val relativePath: String)

    // Gallery apps only index rows in their own Images/Video collections, not Downloads.
    private val pictureTarget =
        Target(
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            Environment.DIRECTORY_PICTURES + "/SekerEagle/",
        )
    private val videoTarget =
        Target(
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
            Environment.DIRECTORY_MOVIES + "/SekerEagle/",
        )
    private val downloadTarget =
        Target(
            MediaStore.Downloads.EXTERNAL_CONTENT_URI,
            Environment.DIRECTORY_DOWNLOADS + "/SekerEagle/",
        )
    private val targets = listOf(pictureTarget, videoTarget, downloadTarget)

    /** Removes rows left pending by a previous process death; no completed download is touched. */
    fun cleanupPending() {
        runCatching {
            for (target in targets)
                resolver.query(
                    target.collection,
                    arrayOf(MediaStore.MediaColumns._ID),
                    MediaStore.MediaColumns.IS_PENDING + "=1 AND " +
                        MediaStore.MediaColumns.RELATIVE_PATH + "=?",
                    arrayOf(target.relativePath),
                    null,
                )?.use { cursor ->
                    val idColumn = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns._ID)
                    while (cursor.moveToNext()) {
                        val uri =
                            android.content.ContentUris.withAppendedId(
                                target.collection,
                                cursor.getLong(idColumn),
                            )
                        resolver.delete(uri, null, null)
                    }
                }
        }
    }

    private fun target(mime: String): Target =
        when {
            mime.startsWith("image/") -> pictureTarget
            mime.startsWith("video/") -> videoTarget
            else -> downloadTarget
        }

    fun save(
        session: NativeSession,
        mode: GalleryMode,
        asset: NativeAsset,
        cancellation: NativeTransferCancellation,
        progress: (Long, Long) -> Unit,
    ): Uri {
        val base =
            NativeGalleryPolicy.base(mode.name) +
                "/assets/" +
                NativeGalleryPolicy.identifier(asset.id)
        cancellation.check()
        val metadata = session.json("GET", base, cancellation = cancellation)
        if (metadata.getInt("mediaRevision") != asset.revision) throw IOException("原件已更新，请刷新图库后下载")
        val size = metadata.getLong("byteSize")
        val mime = metadata.getString("mimeType")
        NativeDownloadPolicy.validate(size, mime)
        val target = target(mime)
        val values =
            ContentValues().apply {
                put(
                    MediaStore.MediaColumns.DISPLAY_NAME,
                    NativeDownloadPolicy.fileName(metadata.getString("originalName")),
                )
                put(MediaStore.MediaColumns.MIME_TYPE, mime)
                put(MediaStore.MediaColumns.RELATIVE_PATH, target.relativePath)
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
        cancellation.check()
        val uri =
            resolver.insert(target.collection, values)
                ?: throw IOException("无法创建下载文件")
        try {
            progress(0, size)
            resolver.openOutputStream(uri, "w")?.use { output ->
                session.downloadOriginal("$base/original", size, mime, output, cancellation) {
                    progress(it, size)
                }
            } ?: throw IOException("无法写入下载目录")
            cancellation.check()
            val current = session.json("GET", base, cancellation = cancellation)
            if (
                current.getInt("mediaRevision") != asset.revision ||
                    current.getLong("byteSize") != size
            )
                throw IOException("下载期间原件发生变化，请刷新后重试")
            cancellation.commit {
                if (
                    resolver.update(
                        uri,
                        ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) },
                        null,
                        null,
                    ) != 1
                )
                    throw IOException("无法保存下载文件")
            }
            return uri
        } catch (reason: Throwable) {
            runCatching { resolver.delete(uri, null, null) }
            throw reason
        }
    }
}
