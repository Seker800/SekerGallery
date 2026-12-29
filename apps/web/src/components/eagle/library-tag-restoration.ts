type TaggedAsset = { manualTags: readonly { id: string }[] };

/** Adding the union to the entire selection would create links that never existed.
 * Capture only removed links and batch assets with identical original tag sets. */
export function planTagRestoration(
  assetIds: readonly string[],
  removeTagIds: readonly string[],
  findAsset: (id: string) => TaggedAsset | undefined,
) {
  const removed = new Set(removeTagIds);
  const groups = new Map<string, { assetIds: string[]; addTagIds: string[] }>();
  let count = 0;
  for (const id of assetIds) {
    const asset = findAsset(id);
    // The selection resolver only knows IDs and versions for unloaded pages.
    // Never claim a reversible write without a complete snapshot.
    if (!asset) return null;
    const addTagIds = asset.manualTags
      .map((tag) => tag.id)
      .filter((tagId) => removed.has(tagId))
      .sort();
    if (!addTagIds.length) continue;
    const key = JSON.stringify(addTagIds);
    const group = groups.get(key);
    if (group) group.assetIds.push(id);
    else groups.set(key, { assetIds: [id], addTagIds });
    count++;
  }
  return count ? { count, batches: [...groups.values()] } : null;
}
