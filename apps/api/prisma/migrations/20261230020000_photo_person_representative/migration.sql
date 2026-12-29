-- Person cards need the first visible current face in confidence order.
-- The review index is ordered by asset, requiring a join and sort of every
-- candidate even when the first face is already visible.
CREATE INDEX "EaglePhotoFace_representative_idx" ON "EaglePhotoFace"
  ("ownerId", "libraryMode", "personId", confidence DESC, id)
  INCLUDE ("assetId", "assetRevision")
  WHERE "isCurrent" AND "personId" IS NOT NULL;
