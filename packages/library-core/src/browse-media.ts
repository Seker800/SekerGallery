/** Browsing excludes stale, editing and motion derivatives in every consumer. */
interface BrowseRendition {
  kind: string;
  revision: number;
  variant?: string | null;
  mimeType?: string;
  width?: number | null;
  height?: number | null;
}
interface BrowseAsset<R extends BrowseRendition> {
  mediaRevision: number;
  mimeType: string;
  renditions: readonly R[];
}
export function currentBrowseRenditions<R extends BrowseRendition>(
  renditions: readonly R[],
  mediaRevision: number,
  kind: string,
): R[] {
  return renditions.filter(
    (row) =>
      row.kind === kind &&
      row.revision === mediaRevision &&
      row.variant !== 'edit' &&
      (!row.mimeType || row.mimeType.startsWith('image/')),
  );
}
export function selectRenditionForWidth<R extends BrowseRendition>(
  renditions: readonly R[],
  mediaRevision: number,
  kind: string,
  targetWidth: number,
): R | undefined {
  const candidates = currentBrowseRenditions(renditions, mediaRevision, kind);
  const known = candidates
    .filter((row) => (row.width ?? 0) > 0)
    .sort((left, right) => left.width! - right.width!);
  return known.find((row) => row.width! >= targetWidth) ?? known.at(-1) ?? candidates[0];
}

export function selectBrowseRendition<R extends BrowseRendition>(
  asset: BrowseAsset<R>,
): R | undefined {
  const current = asset.renditions.filter((row) => row.revision === asset.mediaRevision);
  return (
    current.find(
      ({ kind, mimeType, variant }) =>
        variant !== 'edit' &&
        kind === 'PREVIEW' &&
        (!asset.mimeType.startsWith('image/') || !mimeType || mimeType.startsWith('image/')),
    ) ?? current.find(({ kind }) => kind === 'THUMBNAIL')
  );
}
export function representativePhotoFace<
  T extends { box: readonly number[]; asset: BrowseAsset<BrowseRendition> },
>(faces: readonly T[]): T | undefined {
  let best: T | undefined;
  let pixels = -1;
  for (const face of faces) {
    const preview = selectBrowseRendition(face.asset);
    if (!preview) continue;
    const score =
      (preview.width ?? 0) * (preview.height ?? 0) * (face.box[2] ?? 0) * (face.box[3] ?? 0);
    if (score > pixels) {
      best = face;
      pixels = score;
    }
  }
  return best;
}
