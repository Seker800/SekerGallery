import {
  createPaletteColorScorer,
  COLOR_PALETTE_VERSION,
  type SearchColorSwatch,
} from '@sekereagle/library-core';
import type { MemoryAsset } from './reader-predicate';

export function memoryPaletteKey(swatches: readonly SearchColorSwatch[]): string {
  const first = swatches[0],
    second = swatches[1];
  return `${first?.hex}:${first?.weight}:${second?.hex}:${second?.weight}`;
}
/** Reuse exact palette results within one query; budget exhaustion only disables memoization. */
export function createMemoryColorScorer(
  maxBytes = Number(process.env.EAGLE_READER_COLOR_CACHE_BYTES ?? 8388608),
) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0)
    throw new Error('Invalid color query cache budget');
  const colors = new Map<
    string,
    {
      score: ReturnType<typeof createPaletteColorScorer>;
      scores: Map<string, number | null>;
    }
  >();
  let bytes = 0;
  return (row: MemoryAsset, color: string): number | null => {
    const analysis = (row.colorAnalyses as MemoryAsset[] | undefined)?.find(
      (item) =>
        item.isCurrent &&
        item.status === 'COMPLETED' &&
        item.processorVersion === COLOR_PALETTE_VERSION &&
        item.assetRevision === row.mediaRevision,
    );
    if (!analysis) return null;
    const swatches = analysis.swatches as SearchColorSwatch[];
    const target = color.toLowerCase();
    let entry = colors.get(target);
    if (!entry) {
      entry = { score: createPaletteColorScorer(target), scores: new Map() };
      colors.set(target, entry);
    }
    const { scores } = entry;
    const key =
      typeof analysis.paletteKey === 'string' ? analysis.paletteKey : memoryPaletteKey(swatches);
    const cached = scores.get(key);
    if (cached !== undefined) return cached;
    const score = entry.score(swatches);
    const size = key.length * 2 + 96;
    if (bytes + size <= maxBytes) {
      scores.set(key, score);
      bytes += size;
    }
    return score;
  };
}
