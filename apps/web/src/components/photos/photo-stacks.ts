import type { EagleAssetListItem, EaglePhotoStack } from '../../lib/eagle-api';

export function indexPhotoStacks(stacks: readonly EaglePhotoStack[]) {
  const membership = new Map<string, EaglePhotoStack>();
  for (const stack of stacks) {
    if (stack.assetIds.length < 2) continue;
    for (const id of stack.assetIds) if (!membership.has(id)) membership.set(id, stack);
  }
  return membership;
}

/** Input pages are already deduplicated. Only groups need a second identity check. */
export function collapsePhotoStacks(
  assets: EagleAssetListItem[],
  membership: ReadonlyMap<string, EaglePhotoStack>,
) {
  if (!membership.size) return assets;
  const seenGroups = new Set<string>();
  const rows: EagleAssetListItem[] = [];
  for (const asset of assets) {
    const stack = membership.get(asset.id);
    if (!stack) {
      rows.push(asset);
    } else if (!seenGroups.has(stack.id)) {
      seenGroups.add(stack.id);
      const { cover, timelineAt } = stack;
      rows.push(timelineAt ? { ...cover, chronologicalAt: timelineAt } : cover);
    }
  }
  return rows;
}
