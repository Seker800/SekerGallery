package com.sekereagle.android.core;

import java.io.*;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.*;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Pattern;

/** Bounded byte store; caller supplies encrypted bytes and an opaque, scoped SHA-256 key. */
public final class NativeDiskCache {
  private static final int MAX_ENTRIES = 100_000;
  private static final int MAX_ENTRY_BYTES = 16 * 1024 * 1024 + 64;
  private static final Pattern KEY = Pattern.compile("[a-f0-9]{64}");
  private static final Pattern CACHE_FILE = Pattern.compile("[a-f0-9]{64}\\.cache");
  private final File root;
  private final LinkedHashMap<String, Long> entries = new LinkedHashMap<>(16, .75f, true);
  private final AtomicLong generation = new AtomicLong();
  private long limit, used, stamp;
  private boolean loaded;

  public NativeDiskCache(File root, long limit) {
    if (limit < 0) throw new IllegalArgumentException("Invalid cache limit");
    this.root = root;
    this.limit = limit;
  }

  public long generation() {
    return generation.get();
  }

  public void invalidate() {
    generation.incrementAndGet();
  }

  private static void validate(String key) {
    if (key == null || !KEY.matcher(key).matches())
      throw new IllegalArgumentException("Invalid cache key");
  }

  private File file(String key) {
    return new File(root, key + ".cache");
  }

  private static final class DiskEntry {
    final String key;
    final long size;
    final long modified;

    DiskEntry(String name, BasicFileAttributes attributes) {
      key = name.substring(0, 64);
      size = attributes.size();
      modified = attributes.lastModifiedTime().toMillis();
    }
  }

  // The OS can evict files while the directory is being indexed.
  private static BasicFileAttributes attributes(File file) throws IOException {
    try {
      return Files.readAttributes(
          file.toPath(), BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
    } catch (NoSuchFileException missing) {
      return null;
    }
  }

  /** Returns true when this call has already checked the files on disk. */
  private boolean load() throws IOException {
    if (loaded && root.isDirectory()) return false;
    if (!root.isDirectory() && !root.mkdirs()) throw new IOException("Cache directory unavailable");
    File[] files = root.listFiles();
    if (files == null) throw new IOException("Cache directory unavailable");
    // Sorting File::lastModified issues two filesystem calls on every comparison.
    List<DiskEntry> found = new ArrayList<>(files.length);
    for (File file : files) {
      BasicFileAttributes info = attributes(file);
      if (info == null) continue;
      if (info.isRegularFile()
          && CACHE_FILE.matcher(file.getName()).matches()
          && info.size() > 0
          && info.size() <= MAX_ENTRY_BYTES) {
        found.add(new DiskEntry(file.getName(), info));
      } else Files.deleteIfExists(file.toPath());
    }
    found.sort(
        Comparator.comparingLong((DiskEntry entry) -> entry.modified)
            .thenComparing(entry -> entry.key));
    entries.clear();
    used = 0;
    for (DiskEntry entry : found) {
      entries.put(entry.key, entry.size);
      used += entry.size;
      stamp = Math.max(stamp, entry.modified);
    }
    loaded = true;
    trim(limit);
    return true;
  }

  private void touch(File file) throws IOException {
    stamp = Math.max(System.currentTimeMillis(), stamp + 1);
    if (!file.setLastModified(stamp)) throw new IOException("Cannot update cache entry");
  }

  public synchronized void touch(String key) throws IOException {
    validate(key);
    load();
    if (entries.get(key) == null) return;
    if (file(key).isFile()) touch(file(key));
    else remove(key);
  }

  public synchronized byte[] get(String key) throws IOException {
    validate(key);
    load();
    Long size = entries.get(key);
    if (size == null) return null;
    File file = file(key);
    BasicFileAttributes info = attributes(file);
    if (info == null || !info.isRegularFile() || info.size() != size) {
      remove(key);
      return null;
    }
    byte[] bytes = Files.readAllBytes(file.toPath());
    touch(file);
    return bytes;
  }

  public synchronized boolean put(String key, byte[] bytes, long ticket) throws IOException {
    validate(key);
    load();
    if (ticket != generation.get()
        || bytes.length == 0
        || bytes.length > limit
        || bytes.length > MAX_ENTRY_BYTES) return false;
    File pending = File.createTempFile("entry-", ".pending", root);
    try {
      try (FileOutputStream output = new FileOutputStream(pending)) {
        output.write(bytes);
      }
      if (ticket != generation.get()) return false;
      if (!pending.renameTo(file(key))) throw new IOException("Cannot publish cache entry");
      Long previous = entries.put(key, (long) bytes.length);
      used += bytes.length - (previous == null ? 0 : previous);
      touch(file(key));
      trim(limit);
      return true;
    } finally {
      Files.deleteIfExists(pending.toPath());
    }
  }

  private void trim(long budget) throws IOException {
    Iterator<Map.Entry<String, Long>> iterator = entries.entrySet().iterator();
    while ((used > budget || entries.size() > MAX_ENTRIES) && iterator.hasNext()) {
      Map.Entry<String, Long> entry = iterator.next();
      Files.deleteIfExists(file(entry.getKey()).toPath());
      used -= entry.getValue();
      iterator.remove();
    }
  }

  public synchronized void remove(String key) throws IOException {
    validate(key);
    load();
    Files.deleteIfExists(file(key).toPath());
    Long size = entries.remove(key);
    if (size != null) used -= size;
  }

  public synchronized void clear() throws IOException {
    invalidate();
    load();
    trim(0);
  }

  public synchronized void resize(long bytes) throws IOException {
    if (bytes < 0) throw new IllegalArgumentException("Invalid cache limit");
    invalidate();
    limit = bytes;
    load();
    trim(limit);
  }

  public static final class Usage {
    public final long bytes;
    public final int count;

    private Usage(long bytes, int count) {
      this.bytes = bytes;
      this.count = count;
    }
  }

  public synchronized Usage usage() throws IOException {
    if (load()) return new Usage(used, entries.size());
    Iterator<Map.Entry<String, Long>> iterator = entries.entrySet().iterator();
    while (iterator.hasNext()) {
      Map.Entry<String, Long> entry = iterator.next();
      File file = file(entry.getKey());
      BasicFileAttributes info = attributes(file);
      if (info == null || !info.isRegularFile() || info.size() != entry.getValue()) {
        Files.deleteIfExists(file.toPath());
        used -= entry.getValue();
        iterator.remove();
      }
    }
    return new Usage(used, entries.size());
  }

  public long size() throws IOException {
    return usage().bytes;
  }

  public int count() throws IOException {
    return usage().count;
  }
}
