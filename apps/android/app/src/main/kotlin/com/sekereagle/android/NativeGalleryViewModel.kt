package com.sekereagle.android

import android.Manifest
import android.app.Application
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.sekereagle.android.core.BackupPermissionPolicy
import com.sekereagle.android.core.BackupPolicy
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray

data class NativeIdentity(val scope: String, val email: String, val origin: String)

sealed interface NativeReadRetry {
    data class Page(val next: Boolean, val before: String?, val offset: Long) : NativeReadRetry

    data object Refresh : NativeReadRetry

    data object Previous : NativeReadRetry
}

data class GalleryState(
    val identity: NativeIdentity? = null,
    val restoring: Boolean = true,
    val authenticating: Boolean = false,
    val restoreFailed: Boolean = false,
    val mode: GalleryMode = GalleryMode.PHOTO,
    val sort: GallerySort = GallerySort.CAPTURED_AT,
    val relevance: Boolean = false,
    val timeline: NativeTimeline? = null,
    val windowOffset: Long = 0,
    val scrollRequest: Int = 0,
    val items: List<NativeAsset> = emptyList(),
    val cursor: String? = null,
    val previousCursor: String? = null,
    val loadingPrevious: Boolean = false,
    val prefetchPrevious: Boolean = false,
    val query: String = "",
    val imageSearchStatus: String? = null,
    val loading: Boolean = false,
    val refreshing: Boolean = false,
    val reloadEpoch: Int = 0,
    val loaded: Boolean = false,
    val error: String? = null,
    val readRetry: NativeReadRetry? = null,
    val searchOpen: Boolean = false,
    val searchDraft: String = "",
    val searchFilters: NativeFilters = NativeFilters(),
    val history: List<String> = emptyList(),
    val viewerId: String? = null,
    val accountOpen: Boolean = false,
    val cacheOpen: Boolean = false,
    val transfersOpen: Boolean = false,
    val columns: Int = 3,
    val filters: NativeFilters = NativeFilters(),
    val filterPanel: String? = null,
    val options: NativeOptions = NativeOptions(),
    val optionStatus: Map<NativeOptionSection, NativeOptionStatus> = emptyMap(),
    val selecting: Boolean = false,
    val selected: Set<String> = emptySet(),
    val busy: Boolean = false,
    val message: String? = null,
    val trash: Boolean = false,
    val tagScreenOpen: Boolean = false,
    val favoriteTagId: String? = null,
) {
    val optionsLoading
        get() = optionStatus.values.any { it.loading }

    val optionsError
        get() = optionStatus.values.mapNotNull { it.error }.joinToString("；").ifEmpty { null }
}

/**
 * Paged append with the old `distinctBy { it.id }` semantics: the first occurrence wins, so loaded
 * item instances stay untouched and only genuinely new ids are appended. Returns the original list
 * instance (no reallocation) when the page adds nothing.
 */
internal fun appendNewAssets(
    existing: List<NativeAsset>,
    incoming: List<NativeAsset>,
): List<NativeAsset> {
    if (incoming.isEmpty()) return existing
    val seen = existing.mapTo(HashSet(existing.size)) { it.id }
    val appended = ArrayList<NativeAsset>(minOf(incoming.size, 64))
    for (asset in incoming) if (seen.add(asset.id)) appended.add(asset)
    return if (appended.isEmpty()) existing else existing + appended
}

/**
 * Replace the portion covered by the fresh page, keeping the untouched paging tail. If a full page
 * of new arrivals has no overlap, retain the old window until we see an anchor.
 */
internal fun refreshLoadedWindow(
    existing: List<NativeAsset>,
    cursor: String?,
    page: NativePage,
): NativePage {
    val fresh = page.items.distinctBy { it.id }
    if (page.cursor == null || existing.isEmpty() || fresh.isEmpty())
        return page.copy(items = fresh)
    val boundary = existing.indexOfFirst { it.id == fresh.last().id }
    val freshIds = fresh.mapTo(hashSetOf()) { it.id }
    val merged = ArrayList<NativeAsset>(fresh.size + existing.size - boundary - 1)
    merged.addAll(fresh)
    for (index in boundary + 1 until existing.size) {
        val item = existing[index]
        if (item.id !in freshIds) merged.add(item)
    }
    return page.copy(items = merged, cursor = if (merged.size > fresh.size) cursor else page.cursor)
}

/**
 * Owns the native flow. A cancelled/replaced scope can never publish a response into another one.
 */
class NativeGalleryViewModel(application: Application) : AndroidViewModel(application) {
    private val cityReady =
        viewModelScope.async(Dispatchers.IO) { NativeCity.initialize(application) }

    val mediaCache = NativeMediaCache.get(application)
    private val settings = BackupSettings(application)
    private val mutable = MutableStateFlow(GalleryState())
    val state = mutable.asStateFlow()
    // Short-lived feedback never becomes a selection error or retained library state.
    private val notice = MutableStateFlow<String?>(null)
    val operationNotice = notice.asStateFlow()
    private var noticeJob: Job? = null

    private fun showNotice(text: String, durationMs: Long = 2_200, delayMs: Long = 0): Job {
        dismissNotice()
        return viewModelScope.launch {
            kotlinx.coroutines.delay(delayMs)
            notice.value = text
            kotlinx.coroutines.delay(durationMs)
            notice.value = null
        }.also { noticeJob = it }
    }

    fun dismissNotice() {
        noticeJob?.cancel()
        noticeJob = null
        notice.value = null
    }

    private val retained = MutableStateFlow<Map<GalleryMode, GalleryState>>(emptyMap())
    val retainedLibraries = retained.asStateFlow()
    private val staleLibraries = mutableSetOf<GalleryMode>()
    private val sendRequests = mutableMapOf<String, String>()
    private var prefetchJob: Job? = null
    private var prefetchCancellation: NativeTransferCancellation? = null
    private var foreground = true

    private fun initialLibrary(identity: NativeIdentity, mode: GalleryMode) =
        GalleryState(
            identity = identity,
            restoring = false,
            mode = mode,
            sort = GallerySort.restore(settings, identity.scope, mode),
            history = history(identity.scope, mode),
        )

    private fun clearLibraries() {
        dismissNotice()
        cancelOptions()
        prefetchCancellation?.cancel()
        prefetchJob?.cancel()
        operationWatch?.cancel()
        favoriteRequests.clear()
        ratingRequests.clear()
        favoriteBatchPending = false
        trashEmptyPending = false
        sendRequests.clear()
        retained.value = emptyMap()
        staleLibraries.clear()
    }

    private fun invalidateInactiveLibrary() {
        prefetchCancellation?.cancel()
        prefetchJob?.cancel()
        staleLibraries.addAll(GalleryMode.entries.filter { it != state.value.mode })
    }

    /** Only the other library's first page; never originals or an entire library. */
    private fun prefetchLibrary() {
        val current = state.value
        val identity = current.identity ?: return
        val repo = repository ?: return
        val mode = GalleryMode.entries.first { it != current.mode }
        if (retained.value.containsKey(mode) || prefetchJob?.isActive == true) return
        val snapshot = initialLibrary(identity, mode)
        val cancellation = NativeTransferCancellation().also { prefetchCancellation = it }
        prefetchJob = viewModelScope.launch {
            try {
                val page = repo.page(mode, "", sort = snapshot.sort, cancellation = cancellation)
                val timeline =
                    try {
                        repo.timeline(mode, snapshot.sort, cancellation)
                    } catch (reason: CancellationException) {
                        throw reason
                    } catch (reason: Exception) {
                        if (reason is NativeSession.Failure && reason.status == 401) throw reason
                        null
                    }
                if (
                    repository === repo &&
                        state.value.identity == identity &&
                        state.value.mode != mode
                ) {
                    retained.value =
                        retained.value +
                            (mode to
                                snapshot.copy(
                                    items = page.items,
                                    cursor = page.cursor,
                                    timeline = timeline,
                                    loaded = true,
                                ))
                    staleLibraries.remove(mode)
                }
            } catch (reason: CancellationException) {
                throw reason
            } catch (reason: Exception) {
                if (repository === repo && reason is NativeSession.Failure && reason.status == 401)
                    expire()
                // An optional prefetch failure must not replace the visible library.
            }
        }
    }

    private var session: NativeSession? = null
    var repository: NativeGalleryRepository? = null
        private set

    val transfers = NativeTransferManager.get(application)
    val downloads = transfers.downloads
    private var uploadPickerTarget: Pair<String, GalleryMode>? = null

    fun prepareUploadSelection(): Boolean {
        val current = state.value
        val identity = current.identity ?: return false
        if (current.busy || current.trash || downloads.state.value != null) return false
        uploadPickerTarget = identity.scope to current.mode
        return true
    }

    fun acceptUploadSelection(uris: List<android.net.Uri>) {
        val target = uploadPickerTarget.also { uploadPickerTarget = null } ?: return
        if (uris.isEmpty()) return
        if (state.value.identity?.scope != target.first || state.value.mode != target.second) {
            mutable.value = state.value.copy(message = "账号或模式已变化，请重新选择上传文件")
            return
        }
        val connection = session ?: return
        val identity = state.value.identity ?: return
        runCatching { transfers.enqueue(connection, identity, target.second, uris) }
            .onSuccess { showNotice("已加入传输列表，可继续浏览") }
            .onFailure { mutable.value = state.value.copy(message = it.message ?: "未能加入传输列表，请重试") }
    }

    fun downloadAssets(assets: List<NativeAsset>) {
        val current = state.value
        val connection = session ?: return
        if (current.busy || current.trash || assets.isEmpty()) return
        if (assets.any { candidate -> current.items.none { it.id == candidate.id } }) return
        val identity = current.identity ?: return
        transfers.startDownload(connection, identity, current.mode, assets.toList())
    }

    fun downloadSelected() {
        val current = state.value
        val assets = current.items.filter { it.id in current.selected }
        if (assets.size == current.selected.size) downloadAssets(assets)
    }

    private var operation: Job? = null
    private var pageCancellation: NativeTransferCancellation? = null

    private fun cancelOperation() {
        pageCancellation?.cancel()
        pageCancellation = null
        operation?.cancel()
    }

    private fun beginPageRead(): NativeTransferCancellation {
        cancelOperation()
        return NativeTransferCancellation().also { pageCancellation = it }
    }

    private var sessionJob: Job? = null
    private var signingOut: Job? = null
    private var foregroundJob: Job? = null
    private var optionsJob: Job? = null
    private var optionsGeneration = 0
    private var optionsCancellation: NativeTransferCancellation? = null
    private var timelineJob: Job? = null
    private var timelineCancellation: NativeTransferCancellation? = null
    private var mutation: Job? = null
    private var generation = 0
    private var transferRefreshPending = false
    private var operationWatch: Job? = null
    private val favoriteRequests = mutableSetOf<String>()
    private val ratingRequests = mutableSetOf<String>()
    private var favoriteBatchPending = false
    private var trashEmptyPending = false
    private val viewerExtras = mutableSetOf<String>()

    private fun refreshTransfersWhenIdle() {
        val current = state.value
        if (
            transferRefreshPending &&
                current.viewerId == null &&
                !current.selecting &&
                !current.busy &&
                !current.loading
        ) {
            transferRefreshPending = false
            refresh()
        }
    }

    val serverOrigin: String
        get() = settings.origin()

    init {
        viewModelScope.launch {
            transfers.events.collect { event ->
                if (state.value.identity?.scope == event.scope) {
                    if (event.unauthorized) expire()
                    else {
                        event.message?.let {
                            mutable.value = state.value.copy(message = it)
                        }
                        if (state.value.mode != event.mode) {
                            prefetchJob?.cancel()
                            staleLibraries.add(event.mode)
                        }
                        if (state.value.mode == event.mode) {
                            transferRefreshPending = true
                            refreshTransfersWhenIdle()
                        }
                    }
                }
            }
        }
        restore()
    }

    fun restore() {
        val origin = settings.origin()
        if (
            origin.isEmpty() || settings.value("native-session:$origin", "credential", "").isEmpty()
        ) {
            mutable.value = GalleryState(restoring = false)
            return
        }
        authenticate(origin, null, null)
    }

    fun login(origin: String, email: String, password: String) =
        authenticate(origin, email, password)

    private fun authenticate(origin: String, email: String?, password: String?) {
        downloads.clear()
        clearLibraries()
        if (email != null) {
            transfers.clear()
            mediaCache.invalidate()
            viewModelScope.launch { runCatching { mediaCache.clear() } }
        }
        uploadPickerTarget = null
        sessionJob?.cancel()
        timelineCancellation?.cancel()
        timelineJob?.cancel()
        cancelOperation()
        val request = ++generation
        repository?.clear()
        repository = null
        if (email != null) {
            getApplication<Application>()
                .stopService(Intent(getApplication(), BackupService::class.java))
            settings.active("")
        }
        mutable.value = GalleryState(restoring = email == null, authenticating = email != null)
        sessionJob = viewModelScope.launch {
            try {
                signingOut?.join()
                val normalized = BackupPolicy.origin(origin, BuildConfig.DEBUG)
                val connection =
                    withContext(Dispatchers.IO) { NativeSession.open(getApplication(), normalized) }
                val result =
                    withContext(Dispatchers.IO) {
                        if (email == null) connection.json("GET", "/api/auth/me")
                        else connection.login(email, password.orEmpty())
                    }
                if (request != generation) return@launch
                val user = result.getJSONObject("user")
                val deployment = result.getJSONObject("desktopCache").getString("deploymentId")
                val owner = user.getString("id")
                val scope = BackupPolicy.digest("$normalized\n$deployment\n$owner")
                withContext(Dispatchers.IO) {
                    if (settings.origin() != normalized) settings.origin(normalized)
                    settings.setValue(scope, "origin", normalized)
                    settings.setValue(scope, "owner", owner)
                    settings.setValue(scope, "deployment", deployment)
                    settings.setValue(scope, "email", user.getString("email"))
                    if (settings.active() != scope)
                        getApplication<Application>()
                            .stopService(Intent(getApplication(), BackupService::class.java))
                    settings.active(scope)
                }
                if (request != generation) return@launch
                cityReady.await()
                if (request != generation) return@launch
                session = connection
                repository =
                    NativeGalleryRepository(
                        connection,
                        scope,
                        mediaCache,
                        largeThumbnails =
                            getApplication<Application>().resources.configuration.screenWidthDp >=
                                600,
                    )
                mutable.value =
                    GalleryState(
                        identity = NativeIdentity(scope, user.getString("email"), normalized),
                        restoring = false,
                        history = history(scope, GalleryMode.PHOTO),
                        sort = GallerySort.restore(settings, scope, GalleryMode.PHOTO),
                    )
                load()
                automaticallyBackup()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (request == generation) {
                    if (e is NativeSession.Failure && e.status == 401) expire()
                    mutable.value =
                        GalleryState(
                            restoring = false,
                            restoreFailed =
                                email == null && !(e is NativeSession.Failure && e.status == 401),
                            error =
                                if (e is NativeSession.Failure && e.status == 401 && email != null)
                                    "邮箱或密码错误"
                                else e.message ?: "无法连接，请检查网络后重试",
                        )
                }
            }
        }
    }

    fun switchMode(mode: GalleryMode) {
        val current = state.value
        val identity = current.identity ?: return
        if (current.busy || mode == current.mode) return
        dismissNotice()
        if (transferRefreshPending || (current.loading && current.loaded))
            staleLibraries.add(current.mode)
        transferRefreshPending = false
        downloads.clear()
        uploadPickerTarget = null
        viewerExtras.clear()
        cancelOperation()
        cancelOptions()
        timelineCancellation?.cancel()
        timelineJob?.cancel()
        prefetchCancellation?.cancel()
        prefetchJob?.cancel()
        generation++
        // Retain browsing state, never transient actions or dialogs from the old workspace.
        retained.value =
            retained.value +
                (current.mode to
                    current.copy(
                        loading = false,
                        loadingPrevious = false,
                        prefetchPrevious = false,
                        refreshing = false,
                        optionStatus =
                            current.optionStatus.mapValues { (_, value) ->
                                value.copy(loading = false)
                            },
                        filterPanel = null,
                        selecting = false,
                        selected = emptySet(),
                        viewerId = null,
                        searchOpen = false,
                        accountOpen = false,
                        cacheOpen = false,
                        transfersOpen = false,
                        message = null,
                    ))
        val restored = retained.value[mode] ?: initialLibrary(identity, mode)
        mutable.value = restored
        if (!restored.loaded) load()
        else if (staleLibraries.remove(mode)) refresh()
        else {
            if (restored.timeline == null) repository?.let { loadTimeline(restored, it) }
            prefetchLibrary()
        }
    }

    fun sort(order: GallerySort) {
        val current = state.value
        val identity = current.identity ?: return
        if (current.busy || (current.sort == order && !current.relevance)) return
        settings.setValue(identity.scope, GallerySort.key(current.mode), order.name)
        cancelOperation()
        generation++
        mutable.value =
            current.copy(
                sort = order,
                relevance = false,
                scrollRequest = current.scrollRequest + 1,
                items = emptyList(),
                loaded = false,
                cursor = null,
                previousCursor = null,
                loadingPrevious = false,
                prefetchPrevious = false,
                selecting = false,
                selected = emptySet(),
                viewerId = null,
                error = null,
            )
        load()
    }

    fun sortRelevance() {
        val current = state.value
        if (current.busy || current.relevance) return
        cancelOperation()
        generation++
        mutable.value =
            current.copy(
                relevance = true,
                timeline = null,
                scrollRequest = current.scrollRequest + 1,
                items = emptyList(),
                loaded = false,
                cursor = null,
                previousCursor = null,
                loadingPrevious = false,
                prefetchPrevious = false,
                selecting = false,
                selected = emptySet(),
                viewerId = null,
                error = null,
            )
        load()
    }

    fun load(next: Boolean = false, before: String? = null, offset: Long = 0) {
        if (state.value.busy) return
        val snapshot = state.value
        val repo = repository ?: return
        if (next && (snapshot.loading || snapshot.cursor == null)) return
        val cancellation = beginPageRead()
        val request = ++generation
        mutable.value =
            snapshot.copy(
                loading = true,
                loadingPrevious = false,
                prefetchPrevious = if (next) false else snapshot.prefetchPrevious,
                refreshing = false,
                error = null,
                readRetry = null,
                windowOffset = if (!next && before == null) 0 else snapshot.windowOffset,
            )
        if (!next && !snapshot.relevance) loadTimeline(snapshot, repo)
        operation = viewModelScope.launch {
            try {
                val page =
                    repo.page(
                        snapshot.mode,
                        snapshot.query,
                        if (next) snapshot.cursor else null,
                        snapshot.filters,
                        snapshot.trash,
                        snapshot.sort,
                        before,
                        offset,
                        cancellation = cancellation,
                        relevance = snapshot.relevance,
                    )
                if (request != generation) return@launch
                mutable.value =
                    state.value.copy(
                        // Reuse loaded item instances and append only ids we have not seen so a
                        // page turn never re-hashes or re-allocates the whole loaded list.
                        items =
                            if (next) appendNewAssets(snapshot.items, page.items)
                            else appendNewAssets(emptyList(), page.items),
                        cursor = page.cursor,
                        previousCursor =
                            if (next) snapshot.previousCursor else page.previousCursor,
                        imageSearchStatus = page.imageSearchStatus,
                        loaded = true,
                        loading = false,
                        loadingPrevious = false,
                        refreshing = false,
                    )
                refreshTransfersWhenIdle()
                prefetchLibrary()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (request == generation) {
                    if (e is NativeSession.Failure && e.status == 401) expire()
                    else
                        mutable.value =
                            state.value.copy(
                                loading = false,
                                refreshing = false,
                                error = e.message ?: "加载失败，请重试",
                                readRetry = NativeReadRetry.Page(next, before, offset),
                            )
                }
            }
        }
    }

    fun retryRead() {
        when (val retry = state.value.readRetry) {
            is NativeReadRetry.Page -> load(retry.next, retry.before, retry.offset)
            NativeReadRetry.Refresh -> refresh()
            NativeReadRetry.Previous -> loadPrevious()
            null -> Unit
        }
    }

    /** Re-read the loaded window atomically so stable item keys retain the visible anchor. */
    fun refresh() = refreshWindow(false)

    private fun refreshWindow(deep: Boolean, fromOperation: Boolean = false) {
        val snapshot = state.value
        val repo = repository ?: return
        // A read started before the write cannot confirm the result. Supersede it
        // on receipt, even if scrolling began another page request in the meantime.
        if (!fromOperation && (snapshot.busy || snapshot.loading)) return
        val cancellation = beginPageRead()
        val request = ++generation
        transferRefreshPending = false
        mutable.value =
            snapshot.copy(
                loading = true,
                loadingPrevious = false,
                prefetchPrevious = false,
                refreshing = true,
                reloadEpoch = snapshot.reloadEpoch + 1,
                error = null,
                readRetry = null,
            )
        if (!snapshot.relevance) loadTimeline(snapshot, repo)
        operation = viewModelScope.launch {
            try {
                // Calibrate only the loaded window's first page. Deep pages stay as they are; a
                // full-window reread made every foreground proportional to how far the user had
                // scrolled and could issue hundreds of list requests.
                val firstOffset =
                    if (
                        snapshot.query.isBlank() &&
                            !snapshot.filters.active &&
                            !snapshot.trash
                    )
                        snapshot.windowOffset
                    else 0
                var page =
                    repo.page(
                        snapshot.mode,
                        snapshot.query,
                        null,
                        snapshot.filters,
                        snapshot.trash,
                        snapshot.sort,
                        offset = firstOffset,
                        cancellation = cancellation,
                        relevance = snapshot.relevance,
                    )
                if (request != generation) return@launch
                val previousCursor = page.previousCursor
                val existing = snapshot.items
                val merged: List<NativeAsset>
                val nextCursor: String?
                if (deep) {
                    // Failure recovery is the only path allowed to re-read the whole window; it
                    // is needed to restore optimistically removed items and stale row versions.
                    val items = mutableListOf<NativeAsset>()
                    var cursor: String? = null
                    while (true) {
                        items.addAll(page.items)
                        cursor = page.cursor
                        if (request != generation) return@launch
                        if (cursor == null || items.size >= maxOf(60, existing.size)) break
                        page =
                            repo.page(
                                snapshot.mode,
                                snapshot.query,
                                cursor,
                                snapshot.filters,
                                snapshot.trash,
                                snapshot.sort,
                                offset = 0,
                                cancellation = cancellation,
                                relevance = snapshot.relevance,
                            )
                    }
                    merged = items.distinctBy { it.id }
                    nextCursor = cursor
                } else {
                    val refreshed = refreshLoadedWindow(existing, snapshot.cursor, page)
                    merged = refreshed.items
                    nextCursor = refreshed.cursor
                }
                // A confirmed refresh already read this mode. Invalidate the options
                // once here so returning from the viewer does not repeat the list read.
                if (fromOperation && staleLibraries.remove(snapshot.mode)) {
                    mutable.value = state.value.copy(options = NativeOptions(), optionStatus = emptyMap())
                }
                val selected = state.value.selected
                mutable.value =
                    state.value.copy(
                        items = merged,
                        cursor = nextCursor,
                        previousCursor = previousCursor,
                        imageSearchStatus = page.imageSearchStatus,
                        loaded = true,
                        selected =
                            if (selected.isEmpty()) selected
                            else
                                merged.mapNotNullTo(linkedSetOf()) {
                                    it.id.takeIf(selected::contains)
                                },
                        loading = false,
                        loadingPrevious = false,
                        prefetchPrevious = false,
                        refreshing = false,
                        busy = false,
                    )
                refreshTransfersWhenIdle()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (request == generation) {
                    if (e is NativeSession.Failure && e.status == 401) expire()
                    else
                        mutable.value =
                            state.value.copy(
                                loading = false,
                                refreshing = false,
                                error = e.message ?: "刷新失败，请重试",
                                busy = if (fromOperation) false else state.value.busy,
                                readRetry = NativeReadRetry.Refresh,
                            )
                }
            }
        }
    }

    fun loadPrevious() {
        val snapshot = state.value
        val repo = repository ?: return
        if (snapshot.loading || snapshot.busy || snapshot.windowOffset <= 0) return
        if (
            snapshot.query.isNotBlank() ||
                snapshot.filters.active ||
                snapshot.trash ||
                snapshot.relevance
        )
            return
        val previous = snapshot.previousCursor
        val index = snapshot.timeline
        // Old servers have no previousCursor; fall back to the date boundary + day offset.
        if (previous == null && index == null) {
            mutable.value = snapshot.copy(prefetchPrevious = false)
            return
        }
        val cancellation = beginPageRead()
        val request = ++generation
        mutable.value =
            snapshot.copy(
                loading = true,
                loadingPrevious = true,
                prefetchPrevious = false,
                refreshing = false,
                error = null,
                readRetry = null,
            )
        operation = viewModelScope.launch {
            try {
                val page =
                    if (previous != null)
                        repo.page(
                            snapshot.mode,
                            "",
                            previous,
                            snapshot.filters,
                            snapshot.trash,
                            snapshot.sort,
                            cancellation = cancellation,
                        )
                    else {
                        val start = (snapshot.windowOffset - 60).coerceAtLeast(0)
                        val day = index!!.dayAt(start) ?: return@launch
                        repo.page(
                            snapshot.mode,
                            "",
                            sort = snapshot.sort,
                            before = day.before,
                            offset = start - day.offset,
                            cancellation = cancellation,
                        )
                    }
                if (request != generation) return@launch
                val existingIds = snapshot.items.map { it.id }.toSet()
                val added = page.items.count { it.id !in existingIds }
                val merged = (page.items + snapshot.items).distinctBy { it.id }
                mutable.value =
                    state.value.copy(
                        items = merged,
                        // A keyset page can be shorter than 60; use the real new-item count so
                        // the date slider's absolute window offset stays truthful.
                        windowOffset = (snapshot.windowOffset - added).coerceAtLeast(0),
                        // An empty page with a cursor is anomalous; stop the chain rather than
                        // retrying forever without feedback.
                        previousCursor = if (added == 0) null else page.previousCursor,
                        loading = false,
                        loadingPrevious = false,
                        prefetchPrevious = false,
                        refreshing = false,
                    )
                refreshTransfersWhenIdle()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (request == generation) {
                    if (e is NativeSession.Failure && e.status == 401) expire()
                    else
                        mutable.value =
                            state.value.copy(
                                loading = false,
                                loadingPrevious = false,
                                prefetchPrevious = false,
                                refreshing = false,
                                error = e.message ?: "加载较新照片失败，请重试",
                                readRetry = NativeReadRetry.Previous,
                            )
                }
            }
        }
    }

    private fun loadTimeline(snapshot: GalleryState, repo: NativeGalleryRepository) {
        timelineCancellation?.cancel()
        timelineJob?.cancel()
        timelineCancellation = null
        mutable.value = state.value.copy(timeline = null)
        if (
            snapshot.query.isNotBlank() ||
                snapshot.filters.active ||
                snapshot.trash ||
                snapshot.relevance
        )
            return
        val cancellation = NativeTransferCancellation().also { timelineCancellation = it }
        timelineJob = viewModelScope.launch {
            try {
                val timeline = repo.timeline(snapshot.mode, snapshot.sort, cancellation)
                val current = state.value
                if (
                    current.identity == snapshot.identity &&
                        current.mode == snapshot.mode &&
                        current.sort == snapshot.sort &&
                        current.query.isBlank() &&
                        !current.filters.active &&
                        !current.trash &&
                        !current.relevance
                )
                    mutable.value = current.copy(timeline = timeline)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                /* Ordinary cursor paging remains available if navigation cannot load. */
            }
        }
    }

    fun jumpToDay(day: NativeDay, ordinal: Long = day.offset) {
        val current = state.value
        if (
            current.busy ||
                current.timeline?.days?.contains(day) != true ||
                current.query.isNotBlank() ||
                current.filters.active ||
                current.trash ||
                current.relevance
        )
            return
        val position = ordinal.coerceIn(day.offset, day.offset + day.count - 1)
        mutable.value =
            current.copy(
                items = emptyList(),
                loaded = false,
                cursor = null,
                previousCursor = null,
                loadingPrevious = false,
                prefetchPrevious = true,
                windowOffset = position,
                scrollRequest = current.scrollRequest + 1,
                selecting = false,
                selected = emptySet(),
                viewerId = null,
            )
        load(before = day.before, offset = position - day.offset)
    }

    fun search(value: String, filters: NativeFilters = state.value.filters) {
        if (state.value.busy || filters.validationError() != null) return
        cancelOptions()
        val query = value.trim().take(200)
        val current = state.value
        val history =
            if (query.isBlank()) current.history
            else (listOf(query) + current.history).distinct().take(12)
        current.identity?.let {
            settings.setValue(
                it.scope,
                "native-history:${current.mode}",
                JSONArray(history).toString(),
            )
        }
        mutable.value =
            current.copy(
                query = query,
                imageSearchStatus = null,
                relevance = query.isNotBlank() || filters.smartFolderId.isNotBlank(),
                timeline = null,
                scrollRequest = current.scrollRequest + 1,
                filters = filters,
                filterPanel = null,
                searchDraft = query,
                searchFilters = filters,
                selecting = false,
                selected = emptySet(),
                history = history,
                searchOpen = false,
                viewerId = null,
                items = emptyList(),
                loaded = false,
                cursor = null,
                previousCursor = null,
                loadingPrevious = false,
                prefetchPrevious = false,
            )
        load()
    }

    fun clearHistory() {
        state.value.identity?.let {
            settings.setValue(it.scope, "native-history:${state.value.mode}", "[]")
        }
        mutable.value = state.value.copy(history = emptyList())
    }

    fun openSearch() {
        mutable.value =
            state.value.copy(
                searchOpen = true,
                searchDraft = state.value.query,
                searchFilters = state.value.filters,
                accountOpen = false,
            )
    }

    fun updateSearchDraft(value: String) {
        mutable.value = state.value.copy(searchDraft = value.take(200))
    }

    fun removeFilter(key: String) {
        val current = state.value
        if (current.searchOpen)
            mutable.value = current.copy(searchFilters = current.searchFilters.without(key))
        else applyFilters(current.filters.without(key))
    }

    fun confirmFilters(filters: NativeFilters) {
        if (state.value.busy || filters.validationError() != null) return
        cancelOptions()
        if (state.value.searchOpen) search(state.value.searchDraft, filters)
        else applyFilters(filters)
    }

    fun clearSearch() {
        search("", NativeFilters())
    }

    fun openTransfers() {
        if (state.value.identity != null)
            mutable.value =
                state.value.copy(
                    transfersOpen = true,
                    cacheOpen = false,
                    accountOpen = false,
                    searchOpen = false,
                    viewerId = null,
                )
    }

    fun openCache() {
        mutable.value =
            state.value.copy(
                cacheOpen = true,
                accountOpen = false,
                transfersOpen = false,
                searchOpen = false,
                viewerId = null,
            )
    }

    fun openAccount() {
        mutable.value =
            state.value.copy(
                accountOpen = true,
                cacheOpen = false,
                transfersOpen = false,
                searchOpen = false,
                viewerId = null,
            )
    }

    fun openAsset(id: String, ordinal: Int? = null) {
        if (state.value.selecting) {
            toggleSelection(id, ordinal)
            return
        }
        if (state.value.viewerId == null) viewerExtras.clear()
        mutable.value = state.value.copy(viewerId = id, cacheOpen = false)
    }

    fun openSavedAsset(id: String) {
        val identity = state.value.identity
        val mode = state.value.mode
        refresh()
        val refreshWork = operation
        viewModelScope.launch {
            refreshWork?.join()
            if (state.value.identity != identity || state.value.mode != mode) return@launch
            if (state.value.items.any { it.id == id }) openAsset(id)
            else mutable.value = state.value.copy(message = "照片已保存，当前筛选或浏览位置未包含副本，请返回图库查看")
        }
    }

    fun viewerPage(id: String) {
        val current = state.value
        if (current.viewerId != null && current.items.any { it.id == id })
            mutable.value = current.copy(viewerId = id)
    }

    fun columns(value: Int) {
        mutable.value = state.value.copy(columns = value)
    }

    fun back(): Boolean {
        val s = state.value
        mutable.value =
            when {
                s.tagScreenOpen -> s.copy(tagScreenOpen = false)
                s.cacheOpen -> s.copy(cacheOpen = false)
                s.transfersOpen -> s.copy(transfersOpen = false)
                s.filterPanel != null -> {
                    closePanel()
                    return true
                }
                s.selecting -> s.copy(selecting = false, selected = emptySet())
                s.viewerId != null ->
                    s.copy(
                            viewerId = null,
                            items =
                                if (viewerExtras.isEmpty()) s.items
                                else s.items.filterNot { it.id in viewerExtras },
                        )
                        .also { viewerExtras.clear() }
                s.searchOpen ->
                    s.copy(searchOpen = false, searchDraft = s.query, searchFilters = s.filters)
                s.accountOpen -> s.copy(accountOpen = false)
                s.trash -> {
                    openTrash(false, force = true)
                    return true
                }
                s.filters.active || s.query.isNotEmpty() -> {
                    clearSearch()
                    return true
                }
                s.busy -> return true
                else -> return false
            }
        if (s.transfersOpen && !state.value.transfersOpen) refresh()
        if (s.viewerId != null && state.value.viewerId == null && staleLibraries.remove(s.mode)) {
            mutable.value = state.value.copy(options = NativeOptions(), optionStatus = emptyMap())
            refresh()
        }
        refreshTransfersWhenIdle()
        return true
    }

    private fun cancelOptions() {
        optionsCancellation?.cancel()
        optionsCancellation = null
        optionsJob?.cancel()
        optionsGeneration++
        if (state.value.optionsLoading)
            mutable.value =
                state.value.copy(
                    optionStatus =
                        state.value.optionStatus.mapValues { (_, value) ->
                            value.copy(loading = false)
                        }
                )
    }

    fun openFilters(panel: String) {
        val repo = repository ?: return
        val current = state.value
        if (current.busy) return
        val sections =
            when (panel) {
                "标签",
                "添加标签",
                "移除标签" -> setOf(NativeOptionSection.TAGS)
                "智能文件夹" -> setOf(NativeOptionSection.SMART_FOLDERS)
                "格式" -> setOf(NativeOptionSection.FORMATS)
                "相机",
                "镜头" -> setOf(NativeOptionSection.PHOTOGRAPHY)
                "筛选" ->
                    NativeOptionSection.entries
                        .filter {
                            it != NativeOptionSection.PHOTOGRAPHY ||
                                current.mode == GalleryMode.PHOTO
                        }
                        .toSet()
                else -> emptySet()
            }
        cancelOptions()
        val request = optionsGeneration
        val cancellation = NativeTransferCancellation().also { optionsCancellation = it }
        mutable.value =
            current.copy(
                filterPanel = panel,
                message = null,
                optionStatus =
                    current.optionStatus.mapValues { (_, v) -> v.copy(loading = false) } +
                        sections.associateWith { NativeOptionStatus(loading = true) },
            )
        optionsJob = viewModelScope.launch {
            sections.forEach { section ->
                launch {
                    try {
                        val options = repo.options(current.mode, section, cancellation)
                        if (
                            optionsGeneration == request &&
                                state.value.identity == current.identity &&
                                state.value.mode == current.mode
                        )
                            mutable.value =
                                state.value.copy(
                                    options = state.value.options.merge(section, options),
                                    optionStatus =
                                        state.value.optionStatus +
                                            (section to NativeOptionStatus()),
                                )
                    } catch (reason: CancellationException) {
                        throw reason
                    } catch (reason: Exception) {
                        if (
                            optionsGeneration == request &&
                                state.value.identity == current.identity &&
                                state.value.mode == current.mode
                        ) {
                            if (reason is NativeSession.Failure && reason.status == 401) expire()
                            else
                                mutable.value =
                                    state.value.copy(
                                        optionStatus =
                                            state.value.optionStatus +
                                                (section to
                                                    NativeOptionStatus(
                                                        error = reason.message ?: "无法读取选项"
                                                    ))
                                    )
                        }
                    }
                }
            }
        }
    }

    fun closePanel() {
        if (state.value.busy) return
        cancelOptions()
        mutable.value = state.value.copy(filterPanel = null)
    }

    fun applyFilters(filters: NativeFilters) {
        if (state.value.busy || filters.validationError() != null) return
        mutable.value =
            state.value.copy(
                filters = filters,
                relevance = state.value.query.isNotBlank() || filters.smartFolderId.isNotBlank(),
                timeline = null,
                scrollRequest = state.value.scrollRequest + 1,
                filterPanel = null,
                items = emptyList(),
                loaded = false,
                cursor = null,
                previousCursor = null,
                loadingPrevious = false,
                prefetchPrevious = false,
                selecting = false,
                selected = emptySet(),
                viewerId = null,
            )
        load()
    }

    fun openTrash(value: Boolean = true, force: Boolean = false) {
        if (state.value.busy && !force) return
        mutable.value =
            state.value.copy(
                busy = if (force) false else state.value.busy,
                trash = value,
                relevance = false,
                scrollRequest = state.value.scrollRequest + 1,
                filters = NativeFilters(),
                query = "",
                items = emptyList(),
                loaded = false,
                cursor = null,
                previousCursor = null,
                loadingPrevious = false,
                prefetchPrevious = false,
                viewerId = null,
                accountOpen = false,
                selecting = false,
                selected = emptySet(),
            )
        load()
    }

    fun beginSelection() {
        val current = state.value
        if (!current.busy && current.items.isNotEmpty())
            mutable.value = current.copy(selecting = true, message = null)
    }

    fun startSelection(id: String, ordinal: Int? = null) {
        val s = state.value
        if (s.busy) return
        val selected = NativeSelection.toggleLoaded(s.items, s.selected, id, ordinal) ?: return
        mutable.value = s.copy(selecting = true, message = null, selected = selected)
    }

    fun toggleSelection(id: String, ordinal: Int? = null) {
        val s = state.value
        if (s.busy) return
        val selected = NativeSelection.toggleLoaded(s.items, s.selected, id, ordinal) ?: return
        mutable.value = s.copy(selected = selected)
    }

    fun selectLoaded(ids: Set<String>? = null) {
        val s = state.value
        if (s.busy) return
        val available =
            s.items.mapNotNullTo(linkedSetOf()) { if (ids == null || it.id in ids) it.id else null }
        val allSelected = available.isNotEmpty() && available.all { it in s.selected }
        mutable.value =
            s.copy(
                selected =
                    if (allSelected) s.selected - available
                    else NativeSelection.all(s.selected + available)
            )
    }

    fun toggleFavorite(id: String) {
        val snapshot = state.value
        val repo = repository ?: return
        val asset = snapshot.items.firstOrNull { it.id == id } ?: return
        if (snapshot.busy || snapshot.trash) return
        if (id in favoriteRequests) return
        val target = !asset.favorite
        favoriteRequests.add(id)
        // Optimistic icon state; the received operation is reconciled below.
        mutable.value =
            snapshot.copy(
                busy = true,
                message = null,
                items =
                    state.value.items.map {
                        if (it.id == id) it.copy(favorite = target, rowVersion = it.rowVersion + 1)
                        else it
                    },
            )
        val mode = snapshot.mode
        viewModelScope.launch {
            var watched = false
            try {
                val operationId = repo.setFavorite(mode, id, target)
                staleLibraries.add(mode)
                if (operationId == null) {
                    mutable.value = state.value.copy(busy = false)
                    return@launch
                }
                watched = true
                watchOperation(
                    mode,
                    operationId,
                    onFailure = {
                        repo.invalidateFavorite(mode)
                        mutable.value =
                            state.value.copy(
                                items =
                                    state.value.items.map {
                                        if (it.id == id)
                                            it.copy(
                                                favorite = !target,
                                                rowVersion = asset.rowVersion,
                                            )
                                        else it
                                    },
                                busy = false,
                                message = "收藏操作未完成，已恢复原状态",
                            )
                    },
                    onDone = { favoriteRequests.remove(id) },
                )
            } catch (reason: CancellationException) {
                throw reason
            } catch (reason: Exception) {
                if (session === repo.connection && reason is NativeSession.Failure && reason.status == 401)
                    expire()
                else {
                    repo.invalidateFavorite(mode)
                    mutable.value =
                        state.value.copy(
                            items =
                                state.value.items.map {
                                    if (it.id == id)
                                        it.copy(favorite = !target, rowVersion = asset.rowVersion)
                                    else it
                                },
                            busy = false,
                            message = "收藏操作未确认完成，请刷新核对后重试：${reason.message.orEmpty()}",
                        )
                }
            } finally {
                if (!watched) {
                    favoriteRequests.remove(id)
                    if (state.value.items.any { it.id == id })
                        mutable.value = state.value.copy(busy = false)
                }
            }
        }
    }

    fun openFavorites() {
        val snapshot = state.value
        if (snapshot.busy) return
        val repo = repository ?: return
        val mode = snapshot.mode
        viewModelScope.launch {
            try {
                val tagId =
                    snapshot.favoriteTagId
                        ?: withContext(Dispatchers.IO) { repo.favoriteTagId(mode) }
                if (state.value.mode != mode) return@launch
                if (tagId == null) {
                    mutable.value = state.value.copy(message = "还没有收藏")
                    return@launch
                }
                val current = state.value
                val active =
                    current.query.isBlank() && current.filters.tags == setOf(tagId)
                val next =
                    if (active) current.filters.copy(tags = emptySet())
                    else current.filters.copy(tags = setOf(tagId), tagMatch = "ANY")
                mutable.value = current.copy(favoriteTagId = tagId)
                applyFilters(next)
            } catch (reason: CancellationException) {
                throw reason
            } catch (reason: Exception) {
                if (reason is NativeSession.Failure && reason.status == 401) expire()
                else mutable.value = state.value.copy(message = "收藏暂时不可用：${reason.message.orEmpty()}")
            }
        }
    }

    fun openTagScreen() {
        val current = state.value
        if (current.busy) return
        mutable.value =
            current.copy(
                tagScreenOpen = true,
                accountOpen = false,
                cacheOpen = false,
                transfersOpen = false,
                searchOpen = false,
                filterPanel = null,
                viewerId = null,
                selecting = false,
                selected = emptySet(),
            )
    }

    fun closeTagScreen() {
        mutable.value = state.value.copy(tagScreenOpen = false)
    }

    fun toggleSelectedFavorite() {
        val snapshot = state.value
        if (snapshot.busy || snapshot.trash || snapshot.selected.isEmpty()) return
        if (favoriteBatchPending) return
        val repo = repository ?: return
        val selected = snapshot.items.filter { it.id in snapshot.selected }
        if (selected.size != snapshot.selected.size) return
        val target = !selected.all { it.favorite }
        val original = selected.associateBy { it.id }
        val ids = snapshot.selected
        favoriteBatchPending = true
        mutable.value =
            snapshot.copy(
                busy = true,
                message = null,
                items =
                    snapshot.items.map {
                        if (it.id in ids) it.copy(favorite = target, rowVersion = it.rowVersion + 1)
                        else it
                    },
            )
        viewModelScope.launch {
            try {
                val operationId = repo.setFavoriteAssets(snapshot.mode, ids, target)
                mutable.value = state.value.copy(busy = operationId != null)
                if (operationId == null) {
                    favoriteBatchPending = false
                    refresh()
                } else {
                    watchOperation(
                        snapshot.mode,
                        operationId,
                        onDone = { favoriteBatchPending = false },
                    )
                }
            } catch (reason: CancellationException) {
                throw reason
            } catch (reason: Exception) {
                favoriteBatchPending = false
                if (reason is NativeSession.Failure && reason.status == 401) expire()
                else
                    mutable.value =
                        state.value.copy(
                            busy = false,
                            items =
                                state.value.items.map {
                                    val old = original[it.id]
                                    if (old != null) old else it
                                },
                            message = "收藏未完成：${reason.message.orEmpty()}",
                        )
            }
        }
    }

    fun setRating(id: String, rating: Int?) {
        val snapshot = state.value
        if (snapshot.busy || snapshot.trash) return
        val repo = repository ?: return
        val asset = snapshot.items.firstOrNull { it.id == id } ?: return
        if (asset.rating == rating || id in ratingRequests) return
        ratingRequests.add(id)
        mutable.value =
            snapshot.copy(
                busy = true,
                message = null,
                items =
                    state.value.items.map {
                        if (it.id == id) it.copy(rating = rating, rowVersion = it.rowVersion + 1)
                        else it
                    },
            )
        viewModelScope.launch {
            try {
                val operationId = repo.setRating(snapshot.mode, id, asset.rowVersion, rating)
                if (operationId == null) {
                    ratingRequests.remove(id)
                    mutable.value = state.value.copy(busy = false)
                    refresh()
                } else {
                    watchOperation(
                        snapshot.mode,
                        operationId,
                        onDone = { ratingRequests.remove(id) },
                    )
                }
            } catch (reason: CancellationException) {
                throw reason
            } catch (reason: Exception) {
                ratingRequests.remove(id)
                if (reason is NativeSession.Failure && reason.status == 401) expire()
                else
                    mutable.value =
                        state.value.copy(
                            items =
                                state.value.items.map {
                                    if (it.id == id) it.copy(rating = asset.rating, rowVersion = asset.rowVersion)
                                    else it
                                },
                            busy = false,
                            message = "评分未确认完成，请重试",
                        )
            }
        }
    }

    fun emptyTrash() {
        val snapshot = state.value
        if (snapshot.busy || !snapshot.trash || trashEmptyPending) return
        val repo = repository ?: return
        val mode = snapshot.mode
        trashEmptyPending = true
        mutable.value = snapshot.copy(busy = true, message = null)
        viewModelScope.launch {
            try {
                val operationId = repo.emptyTrash(mode)
                if (operationId == null) {
                    trashEmptyPending = false
                    mutable.value = state.value.copy(busy = false)
                    refresh()
                } else {
                    mutable.value =
                        state.value.copy(busy = false, message = "正在清空回收站")
                    watchOperation(mode, operationId, onDone = { trashEmptyPending = false })
                }
            } catch (reason: CancellationException) {
                throw reason
            } catch (reason: Exception) {
                trashEmptyPending = false
                if (reason is NativeSession.Failure && reason.status == 401) expire()
                else
                    mutable.value =
                        state.value.copy(
                            busy = false,
                            message = "清空回收站未完成：${reason.message.orEmpty()}",
                        )
            }
        }
    }

    fun applyAssetTags(asset: NativeAsset, selected: List<NativeAssetTag>) {
        val snapshot = state.value
        if (snapshot.busy || snapshot.trash) return
        val repo = repository ?: return
        val currentIds = asset.tags.map { it.id }.toSet()
        val selectedIds = selected.map { it.id }.toSet()
        val add = selectedIds - currentIds
        val remove = currentIds - selectedIds
        if (add.isEmpty() && remove.isEmpty()) return
        val favorite = selected.any { it.name == "收藏" }
        mutable.value =
            snapshot.copy(
                message = null,
                items =
                    state.value.items.map {
                        if (it.id == asset.id)
                            it.copy(tags = selected, favorite = favorite, rowVersion = it.rowVersion + 1)
                        else it
                    },
            )
        viewModelScope.launch {
            try {
                val operationId =
                    repo.updateAssetTags(snapshot.mode, asset.id, add, remove)
                if (operationId == null) refresh()
                else watchOperation(snapshot.mode, operationId)
            } catch (reason: CancellationException) {
                throw reason
            } catch (reason: Exception) {
                if (reason is NativeSession.Failure && reason.status == 401) expire()
                else {
                    mutable.value =
                        state.value.copy(
                            items =
                                state.value.items.map {
                                    if (it.id == asset.id) asset else it
                                },
                            message = "标签未确认完成，请重试",
                        )
                }
            }
        }
    }

    fun createTagAndAddSelected(name: String) {
        val snapshot = state.value
        val repo = repository ?: return
        val clean = name.trim()
        if (clean.isEmpty() || snapshot.busy || snapshot.selected.isEmpty()) return
        if (clean == "收藏" || clean == "已编辑") {
            mutable.value = snapshot.copy(message = "收藏／已编辑是系统标签名，请换一个")
            return
        }
        viewModelScope.launch {
            try {
                val created = withContext(Dispatchers.IO) { repo.createTag(snapshot.mode, clean) }
                repo.invalidateOptions(snapshot.mode)
                if (state.value.mode != snapshot.mode) return@launch
                changeSelection("tags", setOf(created.id))
            } catch (reason: CancellationException) {
                throw reason
            } catch (reason: Exception) {
                if (reason is NativeSession.Failure && reason.status == 401) expire()
                else
                    mutable.value =
                        state.value.copy(
                            message = "标签创建失败：${reason.message.orEmpty()}",
                        )
            }
        }
    }

    fun setStackCover(groupId: String, assetId: String) {
        val snapshot = state.value
        val repo = repository ?: return
        if (snapshot.mode != GalleryMode.PHOTO || snapshot.trash || snapshot.busy || snapshot.loading)
            return
        val current = snapshot.items.firstOrNull { it.id == snapshot.viewerId } ?: return
        if (current.stackId != groupId || assetId !in current.stackAssetIds ||
            assetId == current.stackBestAssetId) return
        mutable.value = snapshot.copy(busy = true, message = null)
        viewModelScope.launch {
            try {
                val operationId = repo.setStackBest(snapshot.mode, groupId, assetId)
                if (repository !== repo) return@launch
                if (operationId == null) {
                    mutable.value = state.value.copy(busy = false, message = "主图未确认，请刷新核对")
                    return@launch
                }
                watchOperation(
                    snapshot.mode,
                    operationId,
                    onCommitted = {
                        // The group stays at its timeline anchor, even beyond the first page.
                        val latest = state.value
                        mutable.value =
                            latest.copy(
                                busy = false,
                                message = null,
                                items = latest.items.map { item ->
                                    if (item.stackId == groupId && assetId in item.stackAssetIds)
                                        item.copy(stackBestAssetId = assetId, stackCoverId = assetId)
                                    else item
                                },
                            )
                    },
                )
            } catch (reason: CancellationException) {
                throw reason
            } catch (reason: Exception) {
                if (repository !== repo) return@launch
                if (reason is NativeSession.Failure && reason.status == 401) expire()
                else mutable.value = state.value.copy(busy = false, message = "主图保存失败，请重试")
            }
        }
    }

    fun openStackAsset(asset: NativeAsset) {
        val current = state.value
        if (current.items.any { it.id == asset.id }) {
            openAsset(asset.id)
            return
        }
        val index = current.items.indexOfFirst { it.id == current.viewerId }.coerceAtLeast(0)
        viewerExtras.add(asset.id)
        val items = current.items.toMutableList().apply {
            add((index + 1).coerceAtMost(size), asset)
        }
        mutable.value =
            current.copy(
                items = items.distinctBy { it.id },
                viewerId = asset.id,
                selecting = false,
                selected = emptySet(),
            )
    }

    internal suspend fun readAssetOperations(): List<NativeAssetOperation> {
        val connection = repository ?: return emptyList()
        try {
            return connection.assetOperations.list()
        } catch (reason: NativeSession.Failure) {
            if (repository === connection && reason.status == 401) expire()
            throw reason
        }
    }

    fun sendSelection() {
        val snapshot = state.value
        val repo = repository ?: return
        if (snapshot.busy || snapshot.trash || snapshot.selected.isEmpty()) return
        val assets = snapshot.items.filter { it.id in snapshot.selected }
        if (
            assets.size != snapshot.selected.size ||
                assets.any { !it.mimeType.startsWith("image/") || it.lifecycleStatus != "READY" }
        ) {
            mutable.value = snapshot.copy(message = "请选择已处理完成的图片；配对实况视频会自动随照片发送。")
            return
        }
        val key = "${snapshot.identity?.scope}:${snapshot.mode}:${snapshot.selected.sorted()}"
        val operationId = sendRequests.getOrPut(key) { java.util.UUID.randomUUID().toString() }
        cancelOperation()
        val request = ++generation
        mutable.value =
            snapshot.copy(busy = true, loading = false, refreshing = false, message = null)
        mutation =
            viewModelScope.launch {
                try {
                    val accepted = repo.assetOperations.send(snapshot.mode, snapshot.selected, operationId)
                    if (generation != request) return@launch
                    sendRequests.remove(key)
                    invalidateInactiveLibrary()
                    val sentIds = snapshot.selected
                    mutable.value =
                        state.value.copy(
                            busy = false,
                            selecting = false,
                            selected = emptySet(),
                            transfersOpen = true,
                            items = state.value.items.filterNot { it.id in sentIds },
                        )
                    watchOperation(snapshot.mode, accepted)
                } catch (reason: CancellationException) {
                    throw reason
                } catch (reason: Exception) {
                    if (generation == request) {
                        if (reason is NativeSession.Failure && reason.status == 401) expire()
                        else
                            mutable.value =
                                state.value.copy(
                                    busy = false,
                                    message = "发送未确认，请重试或到传输列表核对：${reason.message.orEmpty()}",
                                )
                    }
                }
            }
    }

    fun changeSelection(action: String, tags: Set<String> = emptySet(), rating: Int? = null) {
        val s = state.value
        if (s.busy || s.selected.isEmpty()) return
        val repo = repository ?: return
        val assets = s.items.filter { it.id in s.selected }
        if (assets.size != s.selected.size) return
        cancelOperation()
        val request = ++generation
        mutable.value = s.copy(busy = true, loading = false, refreshing = false, message = null)
        val candidate = s.mode
        mutation = viewModelScope.launch {
            try {
                val operationId = repo.change(candidate, assets, action, tags, rating)
                if (generation != request) return@launch
                val removed = action == "trash" || action == "restore"
                val removedIds = assets.map { it.id }.toSet()
                val metadataChanged = action in setOf("tags", "removeTags", "rating")
                mutable.value =
                    state.value.copy(
                        // Keep the action lock until the queued operation reaches a terminal
                        // state; accepting 202 must not allow an immediate conflicting edit.
                        busy = operationId != null,
                        selecting = false,
                        selected = emptySet(),
                        filterPanel = null,
                        viewerId = null,
                        items =
                            when {
                                removed -> state.value.items.filterNot { it.id in removedIds }
                                metadataChanged ->
                                    state.value.items.map {
                                        if (it.id in removedIds) it.copy(rowVersion = it.rowVersion + 1)
                                        else it
                                    }
                                else -> state.value.items
                            },
                    )
                if (operationId == null) {
                    showNotice("已完成，共 ${assets.size} 项")
                    refresh()
                } else {
                    watchOperation(candidate, operationId)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (generation == request) {
                    if (e is NativeSession.Failure && e.status == 401) expire()
                    else
                        mutable.value =
                            state.value.copy(
                                busy = false,
                                message =
                                    if (e is NativeSession.Failure && e.status == 409)
                                        "内容已被其他操作更新，请刷新后重试"
                                    else "操作未确认完成，请刷新核对后重试：${e.message.orEmpty()}",
                            )
                }
            }
        }
    }

    private fun watchOperation(
        mode: GalleryMode,
        operationId: String,
        onFailure: (() -> Unit)? = null,
        onCommitted: (() -> Unit)? = null,
        onDone: (() -> Unit)? = null,
    ) {
        val repo = repository ?: run {
            onDone?.invoke()
            return
        }
        operationWatch?.cancel()
        val job =
            viewModelScope.launch {
                try {
                    // Fast commands should not flash an intermediate progress message.
                    val progress = showNotice("已提交，正在后台应用", durationMs = 3_000, delayMs = 500)
                    val result = try {
                        repo.assetOperations.await(mode, operationId)
                    } finally {
                        if (noticeJob === progress) dismissNotice()
                    }
                    if (repository !== repo) return@launch
                    if (result == null) {
                        mutable.value = state.value.copy(busy = false)
                        if (state.value.mode == mode)
                            mutable.value =
                                state.value.copy(
                                    message = "后台操作仍在处理，可在传输列表查看结果"
                                )
                        return@launch
                    }
                    val failed = result.failed > 0 || result.state == "STOPPED"
                    if (onCommitted != null && state.value.mode == mode) {
                        if (failed || result.cancelled > 0 || result.state != "COMPLETED")
                            mutable.value = state.value.copy(busy = false, message = "操作未完成，请刷新核对")
                        else onCommitted()
                        return@launch
                    }
                    if (failed) onFailure?.invoke()
                    if (state.value.mode == mode) {
                        refreshWindow(failed, fromOperation = true)
                    } else {
                        mutable.value = state.value.copy(busy = false)
                        staleLibraries.add(mode)
                        return@launch
                    }
                    when {
                        failed -> mutable.value = state.value.copy(
                            message = "操作已结束，其中 ${result.failed} 项失败，请刷新核对"
                        )
                        result.cancelled > 0 -> showNotice("已取消 ${result.cancelled} 项")
                        else -> showNotice("已完成，共 ${result.total} 项")
                    }
                } catch (reason: CancellationException) {
                    throw reason
                } catch (reason: Exception) {
                    if (reason is NativeSession.Failure && reason.status == 401) expire()
                    else if (state.value.mode == mode)
                        mutable.value =
                            state.value.copy(
                                busy = false,
                                message = "后台操作仍未确认，请稍后在传输列表查看",
                            )
                }
            }
        job.invokeOnCompletion { onDone?.invoke() }
        operationWatch = job
    }

    fun dismissMessage() {
        mutable.value = state.value.copy(message = null)
    }

    fun logout() {
        cancelOperation()
        sessionJob?.cancel()
        generation++
        val old = session
        old?.invalidateLocally()
        expire()
        signingOut = viewModelScope.launch(Dispatchers.IO) { runCatching { old?.logout() } }
    }

    private fun expire() {
        clearLibraries()
        timelineCancellation?.cancel()
        timelineJob?.cancel()
        operationWatch?.cancel()
        foregroundJob?.cancel()
        mediaCache.invalidate()
        viewModelScope.launch { runCatching { mediaCache.clear() } }
        transferRefreshPending = false
        downloads.clear()
        transfers.clear()
        uploadPickerTarget = null
        cancelOperation()
        generation++
        settings.active("")
        getApplication<Application>()
            .stopService(Intent(getApplication(), BackupService::class.java))
        mutation?.cancel()
        repository?.clear()
        repository = null
        session = null
        // The legacy WebView host is retained only for migration; its unencrypted cookie jar must
        // not outlive a native logout/session expiry.
        runCatching { LegacyWebSession.clear() }
        mutable.value = GalleryState(restoring = false)
    }

    fun onForeground(recreated: Boolean = false) {
        // Cold authentication validates once. A real return or recreated Activity validates again,
        // including brief transitions, while keeping the loaded window and its visible anchor.
        if (foreground && !recreated) return
        foreground = true
        val identity = state.value.identity ?: return
        val connection = session ?: return
        if (foregroundJob?.isActive == true) return
        foregroundJob = viewModelScope.launch {
            try {
                val me = withContext(Dispatchers.IO) { connection.json("GET", "/api/auth/me") }
                if (session !== connection || state.value.identity != identity) return@launch
                val scope =
                    BackupPolicy.digest(
                        "${identity.origin}\n${me.getJSONObject("desktopCache").getString("deploymentId")}\n${me.getJSONObject("user").getString("id")}"
                    )
                if (scope != identity.scope) {
                    connection.invalidateLocally()
                    expire()
                } else {
                    invalidateInactiveLibrary()
                    automaticallyBackup()
                    val current = state.value
                    if (
                        !current.loading &&
                            !current.busy &&
                            !current.selecting &&
                            current.viewerId == null &&
                            !current.searchOpen &&
                            current.filterPanel == null &&
                            downloads.state.value?.running != true &&
                            !transfers.state.value.busy
                    )
                        refresh()
                }
            } catch (reason: CancellationException) {
                throw reason
            } catch (reason: Exception) {
                if (
                    session === connection &&
                        reason is NativeSession.Failure &&
                        reason.status == 401
                )
                    expire()
            }
        }
    }

    fun onBackground() {
        foreground = false
    }

    fun backupNeedsMediaPermission(scope: String = state.value.identity?.scope.orEmpty()): Boolean {
        if (scope.isEmpty()) return false
        val rules = runCatching { settings.scanRules(scope) }.getOrNull() ?: return false
        val count =
            (0 until rules.length()).count {
                rules.optJSONObject(it)?.optString("type") == "media"
            }
        return BackupPermissionPolicy.requiresCompleteMediaAccess(count)
    }

    fun mediaPermissionGranted(): Boolean {
        val context = getApplication<Application>()
        val images =
            Build.VERSION.SDK_INT >= 33 &&
                context.checkSelfPermission(Manifest.permission.READ_MEDIA_IMAGES) ==
                    PackageManager.PERMISSION_GRANTED
        val video =
            Build.VERSION.SDK_INT >= 33 &&
                context.checkSelfPermission(Manifest.permission.READ_MEDIA_VIDEO) ==
                    PackageManager.PERMISSION_GRANTED
        val storage =
            Build.VERSION.SDK_INT < 33 &&
                context.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) ==
                    PackageManager.PERMISSION_GRANTED
        return BackupPermissionPolicy.hasCompleteMediaAccess(
            Build.VERSION.SDK_INT,
            images,
            video,
            storage,
        )
    }

    fun mediaPermissionNames(): Array<String> =
        if (Build.VERSION.SDK_INT >= 33)
            arrayOf(Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO)
        else arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)

    private fun automaticallyBackup() {
        val identity = state.value.identity ?: return
        if (
            settings.active() != identity.scope ||
                !settings.flag(identity.scope, "enabled", false) ||
                !settings.flag(identity.scope, "auto", false) ||
                settings.flag(identity.scope, "userPaused", false)
        )
            return
        val lastFinished = settings.value(identity.scope, "lastFinished", "").toLongOrNull() ?: 0L
        if (System.currentTimeMillis() - lastFinished < 5 * 60 * 1000L) return
        // Partial photo grants are not a complete directory scan; wait for explicit consent
        // instead of silently backing up only the selected subset.
        if (backupNeedsMediaPermission(identity.scope) && !mediaPermissionGranted()) {
            settings.setValue(identity.scope, "status", "等待完整的照片和视频访问权限")
            return
        }
        BackupLauncher.start(getApplication(), identity.scope, false)
    }

    private fun history(scope: String, mode: GalleryMode): List<String> =
        runCatching {
                val values = JSONArray(settings.value(scope, "native-history:$mode", "[]"))
                (0 until minOf(12, values.length())).mapNotNull {
                    values.optString(it).takeIf { q -> q.isNotBlank() && q.length <= 200 }
                }
            }
            .getOrDefault(emptyList())

    override fun onCleared() {
        cancelOperation()
        cancelOptions()
        uploadPickerTarget = null
        repository?.clear()
    }
}
