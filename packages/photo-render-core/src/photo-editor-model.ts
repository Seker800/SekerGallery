import { INITIAL_PHOTO_EDITS, type PhotoEdits } from '@sekereagle/library-core';
export {
  DEFAULT_PHOTO_EDITS,
  INITIAL_PHOTO_EDITS,
  CROP_RATIO_PAIRS,
  FIXED_CROP_RATIOS,
  type PhotoEdits,
  type PhotoFilter,
  type CropRatio,
} from '@sekereagle/library-core';

const clampStraighten = (value: number) =>
  Number.isFinite(value) ? Math.max(-45, Math.min(45, value)) : 0;

/**
 * Geometry of the oriented photo: the 90° rotation only swaps the source axes;
 * straighten turns the photo into a rotated rectangle (a polygon, not a box).
 * Crop coordinates live in the oriented bounding box of that polygon.
 */
function photoCropFrame(width: number, height: number, edits: PhotoEdits) {
  const rotated = edits.rotation % 180 !== 0;
  const baseWidth = rotated ? height : width;
  const baseHeight = rotated ? width : height;
  const straighten = clampStraighten(edits.straighten);
  const radians = (straighten * Math.PI) / 180;
  const cos = Math.cos(radians),
    sin = Math.sin(radians);
  const absCos = Math.abs(cos),
    absSin = Math.abs(sin);
  const orientedWidth = baseWidth * absCos + baseHeight * absSin;
  const orientedHeight = baseWidth * absSin + baseHeight * absCos;
  return {
    baseWidth,
    baseHeight,
    radians,
    cos,
    sin,
    absCos,
    absSin,
    orientedWidth,
    orientedHeight,
    centerX: orientedWidth / 2,
    centerY: orientedHeight / 2,
  };
}

/**
 * Crop is measured in oriented source pixels; preview and export share this geometry.
 * The crop center may sit anywhere inside the rotated photo polygon: cropX/cropY are
 * normalized within the exact feasible range of that polygon, not a centered box.
 */
export function photoCrop(width: number, height: number, edits: PhotoEdits, rasterize = true) {
  const frame = photoCropFrame(width, height, edits);
  const { baseWidth, baseHeight, cos, sin, absCos, absSin, orientedWidth, orientedHeight } = frame;
  const ratio =
    edits.cropRatio === 'original'
      ? baseWidth / baseHeight
      : edits.cropRatio === 'free'
        ? edits.cropAspect > 0
          ? edits.cropAspect
          : baseWidth / baseHeight
        : Number(edits.cropRatio.split(':')[0]) / Number(edits.cropRatio.split(':')[1]);
  // Largest centered rectangle of the requested ratio inside the rotated photo.
  // It defines the zoom baseline; any position keeps the corners on photo pixels.
  const fitHeight = Math.min(
    baseHeight,
    baseWidth / ratio,
    baseHeight / (ratio * absSin + absCos),
    baseWidth / (ratio * absCos + absSin),
  );
  const fitWidth = fitHeight * ratio;
  const zoom = Number.isFinite(edits.cropZoom) ? Math.max(1, Math.min(16, edits.cropZoom)) : 1;
  const round = rasterize ? Math.round : (value: number) => value;
  const cropWidth = Math.max(1, round(fitWidth / zoom));
  const cropHeight = Math.max(1, round(fitHeight / zoom));
  // Feasible center travel for this crop size, measured along the photo's own axes.
  const qMaxX = Math.max(0, (baseWidth - (absCos * cropWidth + absSin * cropHeight)) / 2);
  const qMaxY = Math.max(0, (baseHeight - (absSin * cropWidth + absCos * cropHeight)) / 2);
  const cropX = Math.max(0, Math.min(1, edits.cropX));
  const cropY = Math.max(0, Math.min(1, edits.cropY));
  const qx = (cropX * 2 - 1) * qMaxX;
  const qy = (cropY * 2 - 1) * qMaxY;
  const x = round(orientedWidth / 2 + cos * qx - sin * qy - cropWidth / 2);
  const y = round(orientedHeight / 2 + sin * qx + cos * qy - cropHeight / 2);
  return {
    orientedWidth,
    orientedHeight,
    x,
    y,
    width: Math.max(1, cropWidth),
    height: Math.max(1, cropHeight),
    baseWidth,
    baseHeight,
    cos,
    sin,
    qMaxX,
    qMaxY,
    centerX: orientedWidth / 2,
    centerY: orientedHeight / 2,
  };
}

export type PhotoCropRegion = ReturnType<typeof photoCrop>;

export function hasPhotoEdits(edits: PhotoEdits): boolean {
  return Object.keys(INITIAL_PHOTO_EDITS).some(
    (key) => edits[key as keyof PhotoEdits] !== INITIAL_PHOTO_EDITS[key as keyof PhotoEdits],
  );
}
