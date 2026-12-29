import { currentTimeZone, localDayKey } from '@sekereagle/library-core';
import type { EagleAssetListItem, EagleAssetSort, PhotoMetadata } from '../../lib/eagle-api';
import { getLocale } from '../../i18n';

type DatedAsset = Pick<EagleAssetListItem, 'chronologicalAt' | 'libraryAddedAt' | 'createdAt'> & {
  photoMetadata?: Pick<PhotoMetadata, 'capturedAt'> | null;
};

export function getPhotoTimelineDay(
  asset: DatedAsset,
  sort: EagleAssetSort = 'CAPTURED_AT',
  timeZone = currentTimeZone(),
): string | undefined {
  const candidates =
    sort === 'ADDED_AT'
      ? [asset.libraryAddedAt, asset.createdAt]
      : [
          asset.chronologicalAt,
          asset.photoMetadata?.capturedAt,
          asset.libraryAddedAt,
          asset.createdAt,
        ];
  for (const value of candidates) {
    if (!value) continue;
    const instant = Date.parse(value);
    if (Number.isFinite(instant)) return localDayKey(instant, timeZone);
  }
  return undefined;
}

export function getPhotoTimelineMonth(
  asset: DatedAsset,
  sort: EagleAssetSort = 'CAPTURED_AT',
  timeZone = currentTimeZone(),
): string | undefined {
  return getPhotoTimelineDay(asset, sort, timeZone)?.slice(0, 7);
}

/** A new entity replaces the old one when a timestamp changes. Let discarded pages be collected. */
export function createPhotoTimelineSections(
  sort: EagleAssetSort,
  timeZone: string,
  precision: 'month' | 'day',
) {
  const keys = new WeakMap<DatedAsset, string | null>();
  return (assets: readonly (DatedAsset & { id: string })[]) => {
    const sections = new Map<string, string>();
    for (const asset of assets) {
      let key = keys.get(asset);
      if (key === undefined) {
        const day = getPhotoTimelineDay(asset, sort, timeZone);
        key = (precision === 'month' ? day?.slice(0, 7) : day) ?? null;
        keys.set(asset, key);
      }
      if (key) sections.set(asset.id, key);
    }
    return sections;
  };
}

function createLabelFormatter(day: boolean) {
  let locale: string;
  let formatter: Intl.DateTimeFormat;
  return (key: string) => {
    const current = getLocale();
    if (locale !== current) {
      formatter = new Intl.DateTimeFormat(current, {
        year: 'numeric',
        month: 'long',
        day: day ? 'numeric' : undefined,
        timeZone: 'UTC',
      });
      locale = current;
    }
    return formatter.format(new Date(`${key}${day ? '' : '-01'}T00:00:00Z`));
  };
}

export const formatPhotoTimelineMonth = createLabelFormatter(false);
export const formatPhotoTimelineDay = createLabelFormatter(true);
